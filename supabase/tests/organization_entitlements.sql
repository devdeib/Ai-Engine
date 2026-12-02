-- Manual / CI Postgres suite for organization entitlement RPCs (PR1).
-- Requires migration 20261203000001_organization_entitlements.sql applied.
-- Run as a superuser / postgres role. Wrap in a transaction and ROLLBACK.
--
-- This file is NOT executed by Vitest in the Cloud Agent environment.

BEGIN;

-- ---------------------------------------------------------------------------
-- Fixtures: two orgs + entitlement rows (pending/none)
-- ---------------------------------------------------------------------------

CREATE TEMP TABLE _ent_test_orgs (
  label TEXT PRIMARY KEY,
  org_id UUID NOT NULL
);

WITH ins AS (
  INSERT INTO public.organizations (name, slug)
  VALUES
    ('Ent Test A', 'ent-test-a-' || substr(gen_random_uuid()::text, 1, 8)),
    ('Ent Test B', 'ent-test-b-' || substr(gen_random_uuid()::text, 1, 8)),
    ('Ent Test C', 'ent-test-c-' || substr(gen_random_uuid()::text, 1, 8))
  RETURNING id, slug
)
INSERT INTO _ent_test_orgs (label, org_id)
SELECT
  CASE
    WHEN slug LIKE 'ent-test-a-%' THEN 'a'
    WHEN slug LIKE 'ent-test-b-%' THEN 'b'
    ELSE 'c'
  END,
  id
FROM ins;

SELECT public.mutate_organization_entitlement(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'a'),
  'provision_pending',
  'system'
) AS provision_a;

SELECT public.mutate_organization_entitlement(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'b'),
  'provision_pending',
  'system'
) AS provision_b;

SELECT public.mutate_organization_entitlement(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'c'),
  'provision_pending',
  'system'
) AS provision_c;

-- ---------------------------------------------------------------------------
-- Pilot admit: first two succeed; third is exhausted
-- ---------------------------------------------------------------------------

SELECT public.try_admit_pilot_organization(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'a'),
  'signup'
) AS admit_a; -- ok=true, status=active, source=pilot_free

SELECT public.try_admit_pilot_organization(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'b'),
  'signup'
) AS admit_b; -- ok=true

SELECT public.try_admit_pilot_organization(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'c'),
  'signup'
) -> 'error' ->> 'code' AS admit_c_code; -- PILOT_QUOTA_EXHAUSTED

SELECT admitted_count, public_signup_enabled
FROM public.organization_entitlement_pilot_quota
WHERE id = 1; -- admitted_count=2, public_signup_enabled=false

-- Idempotent re-admit
SELECT public.try_admit_pilot_organization(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'a'),
  'signup'
) ->> 'idempotent' AS admit_a_again; -- true

-- ---------------------------------------------------------------------------
-- Suspension preserved across source change; only reactivate clears it
-- ---------------------------------------------------------------------------

SELECT public.mutate_organization_entitlement(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'a'),
  'suspend',
  'platform_admin',
  NULL,
  'abuse review'
) AS suspend_a;

SELECT public.mutate_organization_entitlement(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'a'),
  'grant_manual',
  'platform_admin'
) AS grant_while_suspended; -- status remains suspended, source manual_grant

SELECT status, access_source
FROM public.organization_entitlements
WHERE organization_id = (SELECT org_id FROM _ent_test_orgs WHERE label = 'a');
-- expect: suspended, manual_grant

SELECT public.mutate_organization_entitlement(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'a'),
  'reactivate',
  'platform_admin'
) AS reactivate_a; -- status active

-- (suspended, none) reactivate + set_expiry must REJECT
SELECT public.mutate_organization_entitlement(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'b'),
  'suspend',
  'platform_admin',
  NULL,
  'hold'
) AS suspend_b;

SELECT public.mutate_organization_entitlement(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'b'),
  'revoke_pilot',
  'platform_admin'
) AS revoke_b; -- suspended, none

SELECT public.mutate_organization_entitlement(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'b'),
  'reactivate',
  'platform_admin'
) -> 'error' ->> 'code' AS reactivate_none_code; -- REJECT

SELECT public.mutate_organization_entitlement(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'b'),
  'set_expiry',
  'platform_admin',
  NULL,
  NULL,
  NOW() + INTERVAL '30 days'
) -> 'error' ->> 'code' AS set_expiry_none_code; -- REJECT

-- After revoke, recount must drop and must NOT auto-enable signup
SELECT admitted_count, public_signup_enabled
FROM public.organization_entitlement_pilot_quota
WHERE id = 1; -- admitted_count <= 1, public_signup_enabled still false

-- ---------------------------------------------------------------------------
-- Audit append-only
-- ---------------------------------------------------------------------------

-- Expect exception:
-- UPDATE public.organization_entitlement_events SET reason = 'x';

-- ---------------------------------------------------------------------------
-- Direct anon access must fail (run separately):
-- SET ROLE anon;
-- SELECT * FROM public.organization_entitlements; -- ERROR
-- SELECT public.mutate_organization_entitlement(gen_random_uuid(), 'suspend'); -- ERROR
-- RESET ROLE;

ROLLBACK;
