-- =============================================================================
-- Manual Postgres suite — free access / no organization cap
-- =============================================================================
-- Requires:
--   20261202134220_organization_entitlements.sql
--   20261202144205_free_access_no_organization_cap.sql
--   20261204141118_reject_reactivate_soft_deleted_organization.sql
--
-- Assertions RAISE EXCEPTION on failure. One transaction → ROLLBACK.
-- Does not disable triggers. Does not persist Production changes.
-- =============================================================================

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $$
BEGIN
  IF to_regclass('public.organization_entitlements') IS NULL
     OR to_regclass('public.organization_entitlement_pilot_quota') IS NULL THEN
    RAISE EXCEPTION 'entitlement migrations not applied';
  END IF;

  IF to_regprocedure('public._apply_free_access_normalization()') IS NULL THEN
    RAISE EXCEPTION 'free-access normalization helper missing';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'organization_entitlement_pilot_quota'
      AND column_name = 'admitted_count'
  ) THEN
    RAISE EXCEPTION 'admitted_count still present; free-access migration not applied';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.organization_entitlement_pilot_quota
    WHERE id = 1 AND public_signup_enabled IS TRUE
  ) THEN
    UPDATE public.organization_entitlement_pilot_quota
    SET public_signup_enabled = TRUE, updated_at = NOW()
    WHERE id = 1;
  END IF;
END;
$$;

CREATE TEMP TABLE _ent_run AS
SELECT replace(gen_random_uuid()::text, '-', '') AS run_id;

CREATE TEMP TABLE _ent_test_orgs (
  label TEXT PRIMARY KEY,
  org_id UUID NOT NULL
);

-- ---------------------------------------------------------------------------
-- Fixtures: three free-admit orgs + normalization edge cases
-- ---------------------------------------------------------------------------
WITH run AS (SELECT run_id FROM _ent_run),
ins AS (
  INSERT INTO public.organizations (name, slug)
  SELECT *
  FROM (
    VALUES
      ('Free A ' || (SELECT run_id FROM run), 'free-a-' || (SELECT run_id FROM run)),
      ('Free B ' || (SELECT run_id FROM run), 'free-b-' || (SELECT run_id FROM run)),
      ('Free C ' || (SELECT run_id FROM run), 'free-c-' || (SELECT run_id FROM run)),
      ('Edge Expired None ' || (SELECT run_id FROM run), 'edge-expired-none-' || (SELECT run_id FROM run)),
      ('Edge Suspended ' || (SELECT run_id FROM run), 'edge-suspended-' || (SELECT run_id FROM run)),
      ('Edge Pending None ' || (SELECT run_id FROM run), 'edge-pending-none-' || (SELECT run_id FROM run))
  ) AS v(name, slug)
  RETURNING id, slug
)
INSERT INTO _ent_test_orgs (label, org_id)
SELECT
  CASE
    WHEN slug LIKE 'free-a-%' THEN 'a'
    WHEN slug LIKE 'free-b-%' THEN 'b'
    WHEN slug LIKE 'free-c-%' THEN 'c'
    WHEN slug LIKE 'edge-expired-none-%' THEN 'edge_expired_none'
    WHEN slug LIKE 'edge-suspended-%' THEN 'edge_suspended'
    ELSE 'edge_pending_none'
  END,
  id
FROM ins;

-- Seed pre-normalization entitlement states (edge cases).
INSERT INTO public.organization_entitlements (
  organization_id,
  status,
  access_source,
  expires_at,
  suspended_at,
  suspended_reason,
  notes
)
VALUES
  (
    (SELECT org_id FROM _ent_test_orgs WHERE label = 'edge_expired_none'),
    'expired',
    'none',
    NOW() - INTERVAL '1 day',
    NULL,
    NULL,
    'fixture expired/none'
  ),
  (
    (SELECT org_id FROM _ent_test_orgs WHERE label = 'edge_suspended'),
    'suspended',
    'pilot_free',
    NOW() + INTERVAL '30 days',
    NOW() - INTERVAL '2 hours',
    'ops hold fixture',
    'fixture suspended/pilot_free'
  ),
  (
    (SELECT org_id FROM _ent_test_orgs WHERE label = 'edge_pending_none'),
    'pending',
    'none',
    NOW() + INTERVAL '7 days',
    NULL,
    NULL,
    'fixture pending/none'
  );

-- ---------------------------------------------------------------------------
-- Normalization end-state assertions
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_changed INTEGER;
  v_status TEXT;
  v_source TEXT;
  v_expires TIMESTAMPTZ;
  v_suspended_at TIMESTAMPTZ;
  v_suspended_reason TEXT;
  v_events INTEGER;
BEGIN
  v_changed := public._apply_free_access_normalization();
  IF v_changed < 3 THEN
    RAISE EXCEPTION 'expected normalization to touch edge fixtures, changed=%', v_changed;
  END IF;

  -- expired/none → active/manual_grant, expiry cleared
  SELECT status, access_source, expires_at
  INTO v_status, v_source, v_expires
  FROM public.organization_entitlements
  WHERE organization_id = (
    SELECT org_id FROM _ent_test_orgs WHERE label = 'edge_expired_none'
  );
  IF v_status IS DISTINCT FROM 'active'
     OR v_source IS DISTINCT FROM 'manual_grant'
     OR v_expires IS NOT NULL THEN
    RAISE EXCEPTION
      'expired/none normalize failed: status=% source=% expires=%',
      v_status, v_source, v_expires;
  END IF;

  SELECT COUNT(*)::INTEGER INTO v_events
  FROM public.organization_entitlement_events
  WHERE organization_id = (
      SELECT org_id FROM _ent_test_orgs WHERE label = 'edge_expired_none'
    )
    AND action = 'free_access_normalization'
    AND from_status = 'expired'
    AND to_status = 'active'
    AND from_access_source = 'none'
    AND to_access_source = 'manual_grant'
    AND from_expires_at IS NOT NULL
    AND to_expires_at IS NULL;
  IF v_events < 1 THEN
    RAISE EXCEPTION 'missing accurate audit event for expired/none normalization';
  END IF;

  -- suspended remains suspended; source → manual_grant; expiry cleared;
  -- suspension metadata preserved
  SELECT status, access_source, expires_at, suspended_at, suspended_reason
  INTO v_status, v_source, v_expires, v_suspended_at, v_suspended_reason
  FROM public.organization_entitlements
  WHERE organization_id = (
    SELECT org_id FROM _ent_test_orgs WHERE label = 'edge_suspended'
  );
  IF v_status IS DISTINCT FROM 'suspended'
     OR v_source IS DISTINCT FROM 'manual_grant'
     OR v_expires IS NOT NULL
     OR v_suspended_at IS NULL
     OR v_suspended_reason IS DISTINCT FROM 'ops hold fixture' THEN
    RAISE EXCEPTION
      'suspended normalize failed: status=% source=% expires=% suspended_at=% reason=%',
      v_status, v_source, v_expires, v_suspended_at, v_suspended_reason;
  END IF;

  -- pending/none → active/manual_grant, expiry cleared
  SELECT status, access_source, expires_at
  INTO v_status, v_source, v_expires
  FROM public.organization_entitlements
  WHERE organization_id = (
    SELECT org_id FROM _ent_test_orgs WHERE label = 'edge_pending_none'
  );
  IF v_status IS DISTINCT FROM 'active'
     OR v_source IS DISTINCT FROM 'manual_grant'
     OR v_expires IS NOT NULL THEN
    RAISE EXCEPTION
      'pending/none normalize failed: status=% source=% expires=%',
      v_status, v_source, v_expires;
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- Unlimited free admits (no organization-count cap)
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_a JSONB;
  v_b JSONB;
  v_c JSONB;
  v_count INTEGER;
BEGIN
  v_a := public.try_admit_pilot_organization(
    (SELECT org_id FROM _ent_test_orgs WHERE label = 'a'),
    'signup'
  );
  v_b := public.try_admit_pilot_organization(
    (SELECT org_id FROM _ent_test_orgs WHERE label = 'b'),
    'signup'
  );
  v_c := public.try_admit_pilot_organization(
    (SELECT org_id FROM _ent_test_orgs WHERE label = 'c'),
    'signup'
  );

  IF COALESCE((v_a->>'ok')::boolean, false) IS NOT TRUE
     OR COALESCE((v_b->>'ok')::boolean, false) IS NOT TRUE
     OR COALESCE((v_c->>'ok')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'expected unlimited free admits, got a=% b=% c=%', v_a, v_b, v_c;
  END IF;

  SELECT COUNT(*)::INTEGER INTO v_count
  FROM public.organization_entitlements e
  JOIN _ent_test_orgs t ON t.org_id = e.organization_id
  WHERE t.label IN ('a', 'b', 'c')
    AND e.status = 'active'
    AND e.access_source = 'manual_grant'
    AND e.expires_at IS NULL;

  IF v_count IS DISTINCT FROM 3 THEN
    RAISE EXCEPTION 'expected 3 active free orgs without expiry, got %', v_count;
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- Registration switch, expiry disabled, suspend/reactivate, quota-loser refuse
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_disable JSONB;
  v_re_admit JSONB;
  v_disabled JSONB;
  v_expire JSONB;
  v_set_expiry JSONB;
  v_suspend JSONB;
  v_reactivate JSONB;
  v_enable JSONB;
  v_finalize JSONB;
  v_status TEXT;
  v_source TEXT;
  v_deleted_at TIMESTAMPTZ;
  v_org_id UUID;
BEGIN
  v_disable := public.set_public_signup_enabled(false, NULL, 'test disable');
  IF COALESCE((v_disable->>'ok')::boolean, false) IS NOT TRUE
     OR COALESCE((v_disable->>'public_signup_enabled')::boolean, true) IS NOT FALSE THEN
    RAISE EXCEPTION 'failed to disable public signup: %', v_disable;
  END IF;

  v_re_admit := public.try_admit_pilot_organization(
    (SELECT org_id FROM _ent_test_orgs WHERE label = 'a'),
    'signup'
  );
  IF COALESCE((v_re_admit->>'idempotent')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'expected idempotent re-admit while disabled, got %', v_re_admit;
  END IF;

  -- Valid data-modifying CTE (not INSERT-in-FROM).
  WITH inserted AS (
    INSERT INTO public.organizations (name, slug)
    VALUES (
      'Free D ' || (SELECT run_id FROM _ent_run),
      'free-d-' || (SELECT run_id FROM _ent_run)
    )
    RETURNING id
  )
  INSERT INTO _ent_test_orgs (label, org_id)
  SELECT 'd', id FROM inserted;

  v_disabled := public.try_admit_pilot_organization(
    (SELECT org_id FROM _ent_test_orgs WHERE label = 'd'),
    'signup'
  );
  IF v_disabled->'error'->>'code' IS DISTINCT FROM 'PUBLIC_SIGNUP_DISABLED' THEN
    RAISE EXCEPTION 'expected PUBLIC_SIGNUP_DISABLED, got %', v_disabled;
  END IF;

  v_expire := public.mutate_organization_entitlement(
    (SELECT org_id FROM _ent_test_orgs WHERE label = 'a'),
    'expire',
    'system'
  );
  IF v_expire->'error'->>'code' IS DISTINCT FROM 'EXPIRATION_DISABLED' THEN
    RAISE EXCEPTION 'expected EXPIRATION_DISABLED for expire, got %', v_expire;
  END IF;

  v_set_expiry := public.mutate_organization_entitlement(
    (SELECT org_id FROM _ent_test_orgs WHERE label = 'a'),
    'set_expiry',
    'platform_admin',
    NULL,
    NULL,
    NOW() + INTERVAL '30 days'
  );
  IF v_set_expiry->'error'->>'code' IS DISTINCT FROM 'EXPIRATION_DISABLED' THEN
    RAISE EXCEPTION 'expected EXPIRATION_DISABLED for set_expiry, got %', v_set_expiry;
  END IF;

  v_suspend := public.mutate_organization_entitlement(
    (SELECT org_id FROM _ent_test_orgs WHERE label = 'b'),
    'suspend',
    'platform_admin',
    NULL,
    'ops hold'
  );
  IF COALESCE((v_suspend->>'ok')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'suspend failed: %', v_suspend;
  END IF;

  SELECT status, access_source INTO v_status, v_source
  FROM public.organization_entitlements
  WHERE organization_id = (SELECT org_id FROM _ent_test_orgs WHERE label = 'b');
  IF v_status IS DISTINCT FROM 'suspended' OR v_source IS DISTINCT FROM 'manual_grant' THEN
    RAISE EXCEPTION 'expected suspended/manual_grant, got %/%', v_status, v_source;
  END IF;

  v_reactivate := public.mutate_organization_entitlement(
    (SELECT org_id FROM _ent_test_orgs WHERE label = 'b'),
    'reactivate',
    'platform_admin'
  );
  IF COALESCE((v_reactivate->>'ok')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'reactivate failed: %', v_reactivate;
  END IF;

  v_enable := public.set_public_signup_enabled(true, NULL, 'test re-enable');
  IF COALESCE((v_enable->>'ok')::boolean, false) IS NOT TRUE
     OR COALESCE((v_enable->>'public_signup_enabled')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'failed to re-enable public signup: %', v_enable;
  END IF;

  -- Quota-loser cleanup must refuse mutation (no soft-delete / ban).
  v_org_id := (SELECT org_id FROM _ent_test_orgs WHERE label = 'c');
  SELECT deleted_at INTO v_deleted_at
  FROM public.organizations
  WHERE id = v_org_id;

  v_finalize := public.finalize_signup_quota_loser(
    v_org_id,
    '00000000-0000-0000-0000-000000000001'::uuid
  );
  IF v_finalize->'error'->>'code' IS DISTINCT FROM 'QUOTA_DISABLED' THEN
    RAISE EXCEPTION 'expected QUOTA_DISABLED from finalize, got %', v_finalize;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.organizations
    WHERE id = v_org_id
      AND deleted_at IS DISTINCT FROM v_deleted_at
  ) THEN
    RAISE EXCEPTION 'finalize_signup_quota_loser must not soft-delete organizations';
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- Soft-deleted organizations cannot be reactivated
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_org_id UUID;
  v_result JSONB;
  v_before public.organization_entitlements%ROWTYPE;
  v_after public.organization_entitlements%ROWTYPE;
  v_events_before INTEGER;
  v_events_after INTEGER;
BEGIN
  v_org_id := (SELECT org_id FROM _ent_test_orgs WHERE label = 'b');

  v_result := public.mutate_organization_entitlement(
    v_org_id,
    'suspend',
    'platform_admin',
    NULL,
    'hold before delete'
  );
  IF COALESCE((v_result->>'ok')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'pre-delete suspend failed: %', v_result;
  END IF;

  UPDATE public.organizations
  SET deleted_at = NOW()
  WHERE id = v_org_id;

  SELECT *
  INTO v_before
  FROM public.organization_entitlements
  WHERE organization_id = v_org_id;

  SELECT COUNT(*)::INTEGER
  INTO v_events_before
  FROM public.organization_entitlement_events
  WHERE organization_id = v_org_id;

  v_result := public.mutate_organization_entitlement(
    v_org_id,
    'reactivate',
    'platform_admin',
    NULL,
    'should not restore a deleted organization'
  );
  IF v_result->'error'->>'code' IS DISTINCT FROM 'ORG_DELETED' THEN
    RAISE EXCEPTION 'expected ORG_DELETED for soft-deleted reactivate, got %', v_result;
  END IF;

  SELECT *
  INTO v_after
  FROM public.organization_entitlements
  WHERE organization_id = v_org_id;

  IF v_after.status IS DISTINCT FROM v_before.status
     OR v_after.access_source IS DISTINCT FROM v_before.access_source
     OR v_after.expires_at IS DISTINCT FROM v_before.expires_at
     OR v_after.suspended_at IS DISTINCT FROM v_before.suspended_at
     OR v_after.suspended_reason IS DISTINCT FROM v_before.suspended_reason
     OR v_after.reactivated_at IS DISTINCT FROM v_before.reactivated_at
     OR v_after.updated_at IS DISTINCT FROM v_before.updated_at
     OR v_after.notes IS DISTINCT FROM v_before.notes
     OR v_after.granted_by_user_id IS DISTINCT FROM v_before.granted_by_user_id THEN
    RAISE EXCEPTION 'soft-deleted reactivate changed the entitlement row';
  END IF;

  SELECT COUNT(*)::INTEGER
  INTO v_events_after
  FROM public.organization_entitlement_events
  WHERE organization_id = v_org_id;

  IF v_events_after IS DISTINCT FROM v_events_before THEN
    RAISE EXCEPTION 'soft-deleted reactivate wrote an entitlement event';
  END IF;
END;
$$;

ROLLBACK;
