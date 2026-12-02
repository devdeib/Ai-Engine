-- Manual / CI Postgres suite for organization entitlement RPCs (PR1).
-- Requires migration 20261203000001_organization_entitlements.sql applied.
-- Run as a superuser / postgres role. Wrap in a transaction and ROLLBACK.
--
-- Covers:
--   1) expiry helper + STABLE volatility
--   2) public_signup_enabled blocks new admits
--   3) idempotent re-admit while signup disabled
--   4) switch check under the quota lock (same-transaction observation)
--   5) missing Auth user does not soft-delete org
--   6) non-owner cannot trigger cleanup
--   7) owner+org cleanup succeeds
--   8) cleanup RPC + audit roll back atomically via SAVEPOINT
--   9) quota-first lock order shared by try_admit + finalize
--  10) pilot_admit / try_admit rejected for soft-deleted orgs
--  11) finalize rejects existing pilot_free organizations
--
-- LIMITATION: This suite does NOT run true multi-session concurrency tests.
-- Same-transaction lock/switch simulations are correctness checks only and
-- must not be described as concurrent integration coverage.
--
-- This file is NOT executed by Vitest in the Cloud Agent environment.

BEGIN;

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
-- Fixtures: orgs + pending entitlements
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
    ('Ent Test C', 'ent-test-c-' || substr(gen_random_uuid()::text, 1, 8)),
    ('Ent Test D', 'ent-test-d-' || substr(gen_random_uuid()::text, 1, 8)),
    ('Ent Cleanup', 'ent-cleanup-' || substr(gen_random_uuid()::text, 1, 8))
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

SELECT public.set_public_signup_enabled(false, NULL, 'test disable')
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

SELECT public.set_public_signup_enabled(true, NULL, 'reopen for lock sim')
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
--     Requires auth.users rows. Inserts temporarily disable the signup
--     trigger so handle_new_user does not create extra orgs.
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
  v_trig_name TEXT;
BEGIN
  SELECT t.tgname
  INTO v_trig_name
  FROM pg_trigger t
  JOIN pg_class c ON c.oid = t.tgrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'auth'
    AND c.relname = 'users'
    AND NOT t.tgisinternal
    AND pg_get_triggerdef(t.oid) ILIKE '%handle_new_user%'
  LIMIT 1;

  IF v_trig_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE auth.users DISABLE TRIGGER %I', v_trig_name);
  END IF;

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
      'owner-ent-test@example.com',
      crypt('test-password', gen_salt('bf')),
      NOW(),
      NOW(),
      NOW(),
      '{}'::jsonb,
      '{}'::jsonb
    ),
    (
      v_other,
      '00000000-0000-0000-0000-000000000000',
      'authenticated',
      'authenticated',
      'other-ent-test@example.com',
      crypt('test-password', gen_salt('bf')),
      NOW(),
      NOW(),
      NOW(),
      '{}'::jsonb,
      '{}'::jsonb
    );

  INSERT INTO _ent_test_users (label, user_id) VALUES
    ('owner', v_owner),
    ('other', v_other),
    ('missing', v_missing);

  IF v_trig_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE auth.users ENABLE TRIGGER %I', v_trig_name);
  END IF;
END;
$$;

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
SELECT public.set_public_signup_enabled(true, NULL, 'enable for soft-delete admit tests')
  AS enable_signup_for_deleted_tests;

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

-- Restore org d for any later checks (still inside outer TX)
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

ROLLBACK;
