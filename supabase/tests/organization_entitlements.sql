-- =============================================================================
-- Manual / CI Postgres suite for organization entitlement RPCs (PR1)
-- =============================================================================
-- Requires migration 20261202134220_organization_entitlements.sql ALREADY applied.
--
-- PRODUCTION SAFETY (zeus-production approved run)
-- -----------------------------------------------
-- * Entire script MUST run inside ONE transaction ending in ROLLBACK.
-- * Do NOT execute statement-by-statement (auto-commit would persist writes).
-- * Do NOT omit the final ROLLBACK.
-- * Creates only uniquely tagged fixture rows (slug/email contain run_id).
-- * Never targets pre-existing organization or auth.users rows by id/email.
-- * Does NOT DISABLE/ENABLE triggers on auth.users (avoids AccessExclusiveLock
--   on auth.users). handle_new_user may create extra fixture orgs; they roll back.
-- * Mutates the shared pilot quota singleton (id=1) only inside this TX; ROLLBACK
--   restores it. While the TX is open, quota-affecting RPCs hold FOR UPDATE locks
--   on that singleton — keep the window short / low-traffic.
-- * Aborts if any pilot_free entitlements already exist (refuses to compete with
--   or displace real pilots).
--
-- LIMITATION: This suite does NOT run true multi-session concurrency tests.
-- Same-transaction lock/switch simulations are correctness checks only.
--
-- This file is NOT executed by Vitest in the Cloud Agent environment.
-- =============================================================================

BEGIN;

-- Fail fast rather than block production writers indefinitely.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL idle_in_transaction_session_timeout = '120s';

-- ---------------------------------------------------------------------------
-- Preflight: schema present + empty pilot quota
-- ---------------------------------------------------------------------------

DO $$
BEGIN
  IF to_regclass('public.organization_entitlements') IS NULL
     OR to_regclass('public.organization_entitlement_pilot_quota') IS NULL
     OR to_regclass('public.organization_entitlement_events') IS NULL
     OR to_regclass('public.platform_admins') IS NULL
     OR to_regclass('public.platform_admin_events') IS NULL THEN
    RAISE EXCEPTION
      'PR1 entitlement migration is not applied; aborting without changes';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.organization_entitlement_pilot_quota WHERE id = 1
  ) THEN
    RAISE EXCEPTION 'pilot quota singleton missing; aborting';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.organization_entitlements
    WHERE access_source = 'pilot_free'
  ) THEN
    RAISE EXCEPTION
      'Refusing to run: existing pilot_free entitlement(s) present. Clear/wait until admitted_count=0 before running this suite against shared production.';
  END IF;
END;
$$;

-- Snapshot shared quota for operator visibility (restored by ROLLBACK).
CREATE TEMP TABLE _ent_quota_snapshot AS
SELECT id, admitted_count, public_signup_enabled, updated_at
FROM public.organization_entitlement_pilot_quota
WHERE id = 1;

SELECT * FROM _ent_quota_snapshot;

-- Unique run tag so fixture rows never collide with real data.
CREATE TEMP TABLE _ent_run AS
SELECT
  replace(gen_random_uuid()::text, '-', '') AS run_id,
  ('ent-test-' || replace(gen_random_uuid()::text, '-', '')) AS email_ns;

-- ---------------------------------------------------------------------------
-- 1. Expiry helper volatility + time-dependent behaviour
-- ---------------------------------------------------------------------------

SELECT
  p.proname,
  CASE p.provolatile
    WHEN 'i' THEN 'IMMUTABLE'
    WHEN 's' THEN 'STABLE'
    WHEN 'v' THEN 'VOLATILE'
  END AS volatility
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname = '_entitlement_access_still_denied';
-- expect: STABLE

SELECT public._entitlement_access_still_denied(
  'active',
  'manual_grant',
  NOW() + INTERVAL '1 day',
  NULL
) AS future_expiry_allowed; -- false (not denied)

SELECT public._entitlement_access_still_denied(
  'active',
  'manual_grant',
  NOW() - INTERVAL '1 minute',
  NULL
) AS past_expiry_denied; -- true

SELECT public._entitlement_access_still_denied(
  'active',
  'manual_grant',
  NULL,
  NULL
) AS no_expiry_allowed; -- false

-- ---------------------------------------------------------------------------
-- Fixtures: uniquely tagged orgs + pending entitlements
-- ---------------------------------------------------------------------------

CREATE TEMP TABLE _ent_test_orgs (
  label TEXT PRIMARY KEY,
  org_id UUID NOT NULL
);

WITH run AS (
  SELECT run_id FROM _ent_run
),
ins AS (
  INSERT INTO public.organizations (name, slug)
  SELECT *
  FROM (
    VALUES
      (
        'Ent Test A ' || (SELECT run_id FROM run),
        'ent-test-a-' || (SELECT run_id FROM run)
      ),
      (
        'Ent Test B ' || (SELECT run_id FROM run),
        'ent-test-b-' || (SELECT run_id FROM run)
      ),
      (
        'Ent Test C ' || (SELECT run_id FROM run),
        'ent-test-c-' || (SELECT run_id FROM run)
      ),
      (
        'Ent Test D ' || (SELECT run_id FROM run),
        'ent-test-d-' || (SELECT run_id FROM run)
      ),
      (
        'Ent Cleanup ' || (SELECT run_id FROM run),
        'ent-cleanup-' || (SELECT run_id FROM run)
      )
  ) AS v(name, slug)
  RETURNING id, slug
)
INSERT INTO _ent_test_orgs (label, org_id)
SELECT
  CASE
    WHEN slug LIKE 'ent-test-a-%' THEN 'a'
    WHEN slug LIKE 'ent-test-b-%' THEN 'b'
    WHEN slug LIKE 'ent-test-c-%' THEN 'c'
    WHEN slug LIKE 'ent-test-d-%' THEN 'd'
    ELSE 'cleanup'
  END,
  id
FROM ins;

-- Guard: every fixture org slug must contain this run_id (never a pre-existing row).
DO $$
DECLARE
  v_run TEXT;
  v_bad INT;
BEGIN
  SELECT run_id INTO v_run FROM _ent_run;
  SELECT COUNT(*) INTO v_bad
  FROM _ent_test_orgs t
  JOIN public.organizations o ON o.id = t.org_id
  WHERE o.slug NOT LIKE '%' || v_run || '%';

  IF v_bad > 0 THEN
    RAISE EXCEPTION 'Fixture org slug missing run_id; aborting';
  END IF;
END;
$$;

SELECT public.mutate_organization_entitlement(org_id, 'provision_pending', 'system')
FROM _ent_test_orgs
WHERE label IN ('a', 'b', 'c', 'd', 'cleanup');

-- ---------------------------------------------------------------------------
-- Baseline admits (quota capacity)
-- ---------------------------------------------------------------------------

SELECT public.try_admit_pilot_organization(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'a'),
  'signup'
) AS admit_a; -- ok

SELECT public.try_admit_pilot_organization(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'b'),
  'signup'
) AS admit_b; -- ok → quota full, signup auto-disabled

SELECT public.try_admit_pilot_organization(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'c'),
  'signup'
) -> 'error' ->> 'code' AS admit_c_when_full; -- PILOT_QUOTA_EXHAUSTED or PUBLIC_SIGNUP_DISABLED

-- ---------------------------------------------------------------------------
-- 2 + 3. Switch off blocks new admits; idempotent re-admit still ok
-- ---------------------------------------------------------------------------

-- Free a slot but keep signup disabled (revoke does not auto-enable).
SELECT public.mutate_organization_entitlement(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'b'),
  'revoke_pilot',
  'platform_admin'
) AS revoke_b_for_switch_test;

SELECT public.set_public_signup_enabled(false, NULL, 'ent-test disable ' || (SELECT run_id FROM _ent_run))
  AS force_disable_signup;

SELECT public.try_admit_pilot_organization(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'c'),
  'signup'
) -> 'error' ->> 'code' AS admit_c_disabled; -- PUBLIC_SIGNUP_DISABLED

-- mutate(... pilot_admit ...) with signup actor must also fail.
SELECT public.mutate_organization_entitlement(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'c'),
  'pilot_admit',
  'signup'
) -> 'error' ->> 'code' AS mutate_signup_bypass_blocked; -- PUBLIC_SIGNUP_DISABLED

-- Administrative pilot grant remains allowed while switch is off.
SELECT public.mutate_organization_entitlement(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'c'),
  'pilot_admit',
  'platform_admin'
) AS admin_pilot_while_disabled; -- ok=true

SELECT public.try_admit_pilot_organization(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'a'),
  'signup'
) ->> 'idempotent' AS admit_a_idempotent_while_disabled; -- true

-- ---------------------------------------------------------------------------
-- 4. Same-transaction switch observation under the quota lock
--    (NOT a multi-session concurrency test — see header LIMITATION.)
-- ---------------------------------------------------------------------------

SELECT public.mutate_organization_entitlement(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'c'),
  'revoke_pilot',
  'platform_admin'
) AS revoke_c_again;

SELECT public.set_public_signup_enabled(true, NULL, 'ent-test reopen ' || (SELECT run_id FROM _ent_run))
  AS reopen_signup;

-- Hold the quota lock, flip the switch off, then attempt admit in-lock.
DO $$
DECLARE
  v_quota public.organization_entitlement_pilot_quota%ROWTYPE;
  v_result JSONB;
BEGIN
  v_quota := public._lock_pilot_quota();

  UPDATE public.organization_entitlement_pilot_quota
  SET public_signup_enabled = FALSE, updated_at = NOW()
  WHERE id = 1;

  -- Nested admit must see the disabled switch under the same lock.
  v_result := public.try_admit_pilot_organization(
    (SELECT org_id FROM _ent_test_orgs WHERE label = 'd'),
    'signup'
  );

  IF v_result -> 'error' ->> 'code' IS DISTINCT FROM 'PUBLIC_SIGNUP_DISABLED' THEN
    RAISE EXCEPTION 'expected PUBLIC_SIGNUP_DISABLED under lock, got %', v_result;
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 9. Quota-first lock order (source inspection)
-- ---------------------------------------------------------------------------

SELECT
  p.proname,
  position('_lock_pilot_quota' in pg_get_functiondef(p.oid)) AS quota_lock_pos,
  position('FROM public.organizations' in pg_get_functiondef(p.oid)) AS org_pos,
  position('FROM public.organization_entitlements' in pg_get_functiondef(p.oid)) AS ent_pos
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN ('try_admit_pilot_organization', 'finalize_signup_quota_loser')
ORDER BY p.proname;
-- expect: for both functions, quota_lock_pos > 0 and quota_lock_pos < org_pos
--         (finalize also has org_pos < ent_pos)

-- ---------------------------------------------------------------------------
-- Suspension preserved (regression) on org d (keep a as pilot_free)
-- ---------------------------------------------------------------------------

SELECT public.mutate_organization_entitlement(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'd'),
  'grant_manual',
  'platform_admin'
) AS grant_d;

SELECT public.mutate_organization_entitlement(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'd'),
  'suspend',
  'platform_admin',
  NULL,
  'abuse review'
) AS suspend_d;

SELECT public.mutate_organization_entitlement(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'd'),
  'pilot_admit',
  'platform_admin'
) AS pilot_admit_while_suspended_d;
-- expect: suspended + pilot_free (admin path; suspension preserved)

SELECT status, access_source
FROM public.organization_entitlements
WHERE organization_id = (SELECT org_id FROM _ent_test_orgs WHERE label = 'd');
-- expect: suspended, pilot_free

SELECT public.mutate_organization_entitlement(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'd'),
  'revoke_pilot',
  'platform_admin'
) AS revoke_d_after_suspend; -- suspended, none

-- ---------------------------------------------------------------------------
-- 5–8. finalize_signup_quota_loser validation + transactional cleanup
--     Inserts uniquely tagged auth.users WITHOUT disabling triggers.
--     handle_new_user may create extra orgs/memberships; they roll back with TX.
-- ---------------------------------------------------------------------------

CREATE TEMP TABLE _ent_test_users (
  label TEXT PRIMARY KEY,
  user_id UUID NOT NULL
);

DO $$
DECLARE
  v_owner UUID := gen_random_uuid();
  v_other UUID := gen_random_uuid();
  v_missing UUID := gen_random_uuid();
  v_ns TEXT;
  v_owner_email TEXT;
  v_other_email TEXT;
BEGIN
  SELECT email_ns INTO v_ns FROM _ent_run;
  v_owner_email := 'owner-' || v_ns || '@example.invalid';
  v_other_email := 'other-' || v_ns || '@example.invalid';

  IF EXISTS (
    SELECT 1 FROM auth.users WHERE email IN (v_owner_email, v_other_email)
  ) THEN
    RAISE EXCEPTION 'Fixture auth email already exists; aborting';
  END IF;

  -- Trigger stays ENABLED on purpose (no AccessExclusiveLock on auth.users).
  INSERT INTO auth.users (
    id,
    instance_id,
    aud,
    role,
    email,
    encrypted_password,
    email_confirmed_at,
    created_at,
    updated_at,
    raw_app_meta_data,
    raw_user_meta_data
  )
  VALUES
    (
      v_owner,
      '00000000-0000-0000-0000-000000000000',
      'authenticated',
      'authenticated',
      v_owner_email,
      crypt('test-password', gen_salt('bf')),
      NOW(),
      NOW(),
      NOW(),
      '{}'::jsonb,
      jsonb_build_object('ent_test_run', (SELECT run_id FROM _ent_run))
    ),
    (
      v_other,
      '00000000-0000-0000-0000-000000000000',
      'authenticated',
      'authenticated',
      v_other_email,
      crypt('test-password', gen_salt('bf')),
      NOW(),
      NOW(),
      NOW(),
      '{}'::jsonb,
      jsonb_build_object('ent_test_run', (SELECT run_id FROM _ent_run))
    );

  INSERT INTO _ent_test_users (label, user_id) VALUES
    ('owner', v_owner),
    ('other', v_other),
    ('missing', v_missing);
END;
$$;

-- Attach fixture users only to the fixture cleanup org (never a pre-existing org).
INSERT INTO public.organization_members (
  organization_id,
  user_id,
  role
)
VALUES (
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'cleanup'),
  (SELECT user_id FROM _ent_test_users WHERE label = 'owner'),
  'owner'
);

INSERT INTO public.organization_members (
  organization_id,
  user_id,
  role
)
VALUES (
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'cleanup'),
  (SELECT user_id FROM _ent_test_users WHERE label = 'other'),
  'agent'
);

-- 5. Missing Auth user: no org soft-delete
SAVEPOINT before_missing_user;
SELECT public.finalize_signup_quota_loser(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'cleanup'),
  (SELECT user_id FROM _ent_test_users WHERE label = 'missing')
) -> 'error' ->> 'code' AS missing_user_code; -- USER_NOT_FOUND

SELECT deleted_at IS NULL AS cleanup_org_still_active
FROM public.organizations
WHERE id = (SELECT org_id FROM _ent_test_orgs WHERE label = 'cleanup'); -- true
RELEASE SAVEPOINT before_missing_user;

-- 6. Non-owner: no mutation
SAVEPOINT before_non_owner;
SELECT public.finalize_signup_quota_loser(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'cleanup'),
  (SELECT user_id FROM _ent_test_users WHERE label = 'other')
) -> 'error' ->> 'code' AS non_owner_code; -- OWNERSHIP_MISMATCH

SELECT deleted_at IS NULL AS cleanup_org_untouched
FROM public.organizations
WHERE id = (SELECT org_id FROM _ent_test_orgs WHERE label = 'cleanup'); -- true

SELECT banned_until IS NULL AS other_user_not_banned
FROM auth.users
WHERE id = (SELECT user_id FROM _ent_test_users WHERE label = 'other'); -- true
RELEASE SAVEPOINT before_non_owner;

-- 11. Cleanup rejection for existing pilot organizations
SELECT public.mutate_organization_entitlement(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'cleanup'),
  'pilot_admit',
  'platform_admin'
) AS cleanup_admin_pilot;

SELECT public.finalize_signup_quota_loser(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'cleanup'),
  (SELECT user_id FROM _ent_test_users WHERE label = 'owner')
) -> 'error' ->> 'code' AS pilot_cleanup_rejected; -- REJECT

SELECT deleted_at IS NULL AS cleanup_org_not_deleted_after_pilot_reject
FROM public.organizations
WHERE id = (SELECT org_id FROM _ent_test_orgs WHERE label = 'cleanup'); -- true

SELECT banned_until IS NULL AS owner_not_banned_after_pilot_reject
FROM auth.users
WHERE id = (SELECT user_id FROM _ent_test_users WHERE label = 'owner'); -- true

SELECT public.mutate_organization_entitlement(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'cleanup'),
  'revoke_pilot',
  'platform_admin'
) AS cleanup_revoke_pilot;

-- 8. Atomic rollback of the actual cleanup RPC (not manual UPDATE/INSERT)
SAVEPOINT cleanup_rpc_tx;
SELECT public.finalize_signup_quota_loser(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'cleanup'),
  (SELECT user_id FROM _ent_test_users WHERE label = 'owner')
) AS cleanup_rpc_inside_savepoint; -- ok=true inside savepoint

SELECT deleted_at IS NOT NULL AS cleanup_visible_before_rollback
FROM public.organizations
WHERE id = (SELECT org_id FROM _ent_test_orgs WHERE label = 'cleanup'); -- true

ROLLBACK TO SAVEPOINT cleanup_rpc_tx;

SELECT deleted_at IS NULL AS cleanup_org_restored_after_rpc_rollback
FROM public.organizations
WHERE id = (SELECT org_id FROM _ent_test_orgs WHERE label = 'cleanup'); -- true

SELECT
  banned_until IS NULL
  OR banned_until <= NOW() AS owner_ban_restored_after_rpc_rollback
FROM auth.users
WHERE id = (SELECT user_id FROM _ent_test_users WHERE label = 'owner'); -- true

SELECT COUNT(*) = 0 AS cleanup_audit_absent_after_rpc_rollback
FROM public.organization_entitlement_events
WHERE organization_id = (SELECT org_id FROM _ent_test_orgs WHERE label = 'cleanup')
  AND action = 'signup_race_loser_cleanup'; -- true

-- 10. Soft-deleted organizations cannot be pilot-admitted
--     Regression: direct mutate(... 'pilot_admit' ...) must re-read deleted_at
--     under FOR UPDATE AFTER acquiring the quota lock (not a stale pre-lock read).
SELECT public.set_public_signup_enabled(
  true,
  NULL,
  'ent-test enable soft-delete ' || (SELECT run_id FROM _ent_run)
) AS enable_signup_for_deleted_tests;

UPDATE public.organizations
SET deleted_at = NOW(), updated_at = NOW()
WHERE id = (SELECT org_id FROM _ent_test_orgs WHERE label = 'd');

SELECT public.mutate_organization_entitlement(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'd'),
  'pilot_admit',
  'platform_admin'
) -> 'error' ->> 'code' AS soft_deleted_mutate_pilot; -- ORG_DELETED

SELECT public.try_admit_pilot_organization(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'd'),
  'signup'
) -> 'error' ->> 'code' AS soft_deleted_try_admit; -- ORG_DELETED

-- Source-order regression for mutate pilot path: quota lock precedes org FOR UPDATE
-- which precedes ORG_DELETED check (stale deleted_at race fix).
SELECT
  position('v_quota := public._lock_pilot_quota()' in def) AS quota_lock_pos,
  position('FROM public.organizations' in def) AS org_pos,
  position('FOR UPDATE' in substring(def from position('FROM public.organizations' in def))) AS org_for_update_rel,
  position('ORG_DELETED' in def) AS org_deleted_pos
FROM (
  SELECT pg_get_functiondef(p.oid) AS def
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = 'mutate_organization_entitlement'
) s;
-- expect: quota_lock_pos > 0, org_pos > quota_lock_pos, org_for_update_rel > 0,
--         org_deleted_pos > org_pos

-- Restore fixture org d only (still inside outer TX)
UPDATE public.organizations
SET deleted_at = NULL, updated_at = NOW()
WHERE id = (SELECT org_id FROM _ent_test_orgs WHERE label = 'd');

-- 7. Happy path: owner + org cleanup succeeds (includes audit)
SELECT public.finalize_signup_quota_loser(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'cleanup'),
  (SELECT user_id FROM _ent_test_users WHERE label = 'owner')
) AS cleanup_ok; -- ok=true

SELECT deleted_at IS NOT NULL AS cleanup_org_deleted
FROM public.organizations
WHERE id = (SELECT org_id FROM _ent_test_orgs WHERE label = 'cleanup'); -- true

SELECT banned_until IS NOT NULL AND banned_until > NOW() AS owner_banned
FROM auth.users
WHERE id = (SELECT user_id FROM _ent_test_users WHERE label = 'owner'); -- true

SELECT COUNT(*) >= 1 AS cleanup_audit_present
FROM public.organization_entitlement_events
WHERE organization_id = (SELECT org_id FROM _ent_test_orgs WHERE label = 'cleanup')
  AND action = 'signup_race_loser_cleanup'; -- true

-- Idempotent retry
SELECT public.finalize_signup_quota_loser(
  (SELECT org_id FROM _ent_test_orgs WHERE label = 'cleanup'),
  (SELECT user_id FROM _ent_test_users WHERE label = 'owner')
) ->> 'idempotent' AS cleanup_idempotent; -- true

-- ---------------------------------------------------------------------------
-- Post-checks before ROLLBACK (operator confirmation)
-- ---------------------------------------------------------------------------

SELECT
  (SELECT COUNT(*) FROM public.organizations o
     JOIN _ent_test_orgs t ON t.org_id = o.id) AS fixture_orgs_in_tx,
  (SELECT admitted_count FROM public.organization_entitlement_pilot_quota WHERE id = 1)
    AS quota_count_before_rollback,
  (SELECT public_signup_enabled FROM public.organization_entitlement_pilot_quota WHERE id = 1)
    AS signup_enabled_before_rollback,
  (SELECT admitted_count FROM _ent_quota_snapshot) AS quota_count_snapshot,
  (SELECT public_signup_enabled FROM _ent_quota_snapshot) AS signup_enabled_snapshot;

-- CRITICAL: discard every write from this session.
ROLLBACK;

-- Optional verification in a NEW autocommit query after the script:
--   SELECT admitted_count, public_signup_enabled
--   FROM public.organization_entitlement_pilot_quota WHERE id = 1;
-- Expect values equal to the pre-run snapshot.
--   SELECT COUNT(*) FROM public.organizations WHERE slug LIKE 'ent-test-%' OR slug LIKE 'ent-cleanup-%';
-- Expect 0 leftover fixture orgs.
--   SELECT COUNT(*) FROM auth.users WHERE email LIKE '%@example.invalid';
-- Expect 0 leftover fixture users.
