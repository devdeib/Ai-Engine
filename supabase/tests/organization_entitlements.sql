-- =============================================================================
-- Manual Postgres suite — free access / no organization cap
-- =============================================================================
-- Requires:
--   20261202134220_organization_entitlements.sql
--   20261202150000_free_access_no_organization_cap.sql
--
-- Product rules under test:
--   * no organization-count limit
--   * public signup switch can manually disable registration
--   * every org can receive active free access
--   * expire/set_expiry are disabled
--   * suspend/reactivate remain available
--   * finalize_signup_quota_loser refuses mutation
--
-- Assertions RAISE EXCEPTION on failure. Run as one transaction → ROLLBACK.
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
    -- Suite assumes default-open registration; enable for this transaction.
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

WITH run AS (SELECT run_id FROM _ent_run),
ins AS (
  INSERT INTO public.organizations (name, slug)
  SELECT *
  FROM (
    VALUES
      ('Free A ' || (SELECT run_id FROM run), 'free-a-' || (SELECT run_id FROM run)),
      ('Free B ' || (SELECT run_id FROM run), 'free-b-' || (SELECT run_id FROM run)),
      ('Free C ' || (SELECT run_id FROM run), 'free-c-' || (SELECT run_id FROM run))
  ) AS v(name, slug)
  RETURNING id, slug
)
INSERT INTO _ent_test_orgs (label, org_id)
SELECT
  CASE
    WHEN slug LIKE 'free-a-%' THEN 'a'
    WHEN slug LIKE 'free-b-%' THEN 'b'
    ELSE 'c'
  END,
  id
FROM ins;

DO $$
DECLARE
  v_a JSONB;
  v_b JSONB;
  v_c JSONB;
  v_count INTEGER;
BEGIN
  -- Unlimited free grants (more than former cap of 2)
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
  WHERE e.status = 'active' AND e.access_source = 'manual_grant';

  IF v_count IS DISTINCT FROM 3 THEN
    RAISE EXCEPTION 'expected 3 active free orgs, got %', v_count;
  END IF;
END;
$$;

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

  INSERT INTO _ent_test_orgs (label, org_id)
  SELECT 'd', id
  FROM (
    INSERT INTO public.organizations (name, slug)
    VALUES (
      'Free D ' || (SELECT run_id FROM _ent_run),
      'free-d-' || (SELECT run_id FROM _ent_run)
    )
    RETURNING id
  ) ins;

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

  v_finalize := public.finalize_signup_quota_loser(
    (SELECT org_id FROM _ent_test_orgs WHERE label = 'c'),
    '00000000-0000-0000-0000-000000000001'::uuid
  );
  IF v_finalize->'error'->>'code' IS DISTINCT FROM 'QUOTA_DISABLED' THEN
    RAISE EXCEPTION 'expected QUOTA_DISABLED from finalize, got %', v_finalize;
  END IF;
END;
$$;

ROLLBACK;
