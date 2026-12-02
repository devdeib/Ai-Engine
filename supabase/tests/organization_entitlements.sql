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
--
-- Run as a single transaction ending in ROLLBACK. Do not auto-commit.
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

-- Unlimited free grants (more than former cap of 2)
SELECT public.try_admit_pilot_organization(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'a'),
  'signup'
) AS admit_a;

SELECT public.try_admit_pilot_organization(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'b'),
  'signup'
) AS admit_b;

SELECT public.try_admit_pilot_organization(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'c'),
  'signup'
) AS admit_c; -- must succeed (no organization-count limit)

SELECT COUNT(*) AS free_active_orgs
FROM public.organization_entitlements e
JOIN _ent_test_orgs t ON t.org_id = e.organization_id
WHERE e.status = 'active' AND e.access_source = 'manual_grant';
-- expect: 3

-- Manual registration switch
SELECT public.set_public_signup_enabled(false, NULL, 'test disable')
  AS disable_signup;

SELECT public.try_admit_pilot_organization(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'a'),
  'signup'
) ->> 'idempotent' AS re_admit_while_disabled; -- true (already has access)

-- Fresh org while registration is disabled
WITH run AS (SELECT run_id FROM _ent_run),
ins AS (
  INSERT INTO public.organizations (name, slug)
  VALUES (
    'Free D ' || (SELECT run_id FROM run),
    'free-d-' || (SELECT run_id FROM run)
  )
  RETURNING id
)
INSERT INTO _ent_test_orgs (label, org_id)
SELECT 'd', id FROM ins;

SELECT public.try_admit_pilot_organization(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'd'),
  'signup'
) -> 'error' ->> 'code' AS disabled_admit_code; -- PUBLIC_SIGNUP_DISABLED

-- Expiration disabled
SELECT public.mutate_organization_entitlement(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'a'),
  'expire',
  'system'
) -> 'error' ->> 'code' AS expire_code; -- EXPIRATION_DISABLED

SELECT public.mutate_organization_entitlement(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'a'),
  'set_expiry',
  'platform_admin',
  NULL,
  NULL,
  NOW() + INTERVAL '30 days'
) -> 'error' ->> 'code' AS set_expiry_code; -- EXPIRATION_DISABLED

-- Suspend / reactivate preserved
SELECT public.mutate_organization_entitlement(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'b'),
  'suspend',
  'platform_admin',
  NULL,
  'ops hold'
) AS suspend_b;

SELECT status, access_source
FROM public.organization_entitlements
WHERE organization_id = (SELECT org_id FROM _ent_test_orgs WHERE label = 'b');
-- expect: suspended, manual_grant

SELECT public.mutate_organization_entitlement(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'b'),
  'reactivate',
  'platform_admin'
) AS reactivate_b;

SELECT public.set_public_signup_enabled(true, NULL, 'test re-enable')
  AS enable_signup;

-- Quota-loser cleanup must refuse mutation in the free phase
SELECT public.finalize_signup_quota_loser(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'c'),
  '00000000-0000-0000-0000-000000000001'::uuid
) -> 'error' ->> 'code' AS finalize_code; -- QUOTA_DISABLED

ROLLBACK;
