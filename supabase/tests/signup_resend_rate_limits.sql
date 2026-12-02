-- Manual / CI Postgres suite for signup resend rate-limit RPCs.
-- Requires migration 20261202000001_signup_resend_rate_limits.sql applied.
-- Run as a superuser/service_role capable role, then verify anon is denied.
--
-- This file is NOT executed by Vitest in the Cloud Agent environment.

BEGIN;

-- Independent hashes
SELECT public.claim_signup_resend_attempt(
  repeat('a', 64)
) ->> 'allowed' AS first_a; -- true

SELECT public.claim_signup_resend_attempt(
  repeat('b', 64)
) ->> 'allowed' AS first_b; -- true

-- Cooldown on same hash
SELECT public.claim_signup_resend_attempt(
  repeat('a', 64)
) ->> 'reason' AS second_a_reason; -- cooldown

-- Release restores capacity for an unexpected Auth failure path
SELECT public.release_signup_resend_attempt(
  repeat('a', 64)
) ->> 'released' AS released_a; -- true

SELECT public.claim_signup_resend_attempt(
  repeat('a', 64)
) ->> 'allowed' AS after_release_a; -- true (subject to 60s if release didn't remove enough — expect true if last popped)

-- Direct table access as anon must fail (run separately under anon role):
-- SET ROLE anon;
-- SELECT * FROM public.auth_signup_resend_rate_limits;  -- ERROR
-- SELECT public.claim_signup_resend_attempt(repeat('c', 64)); -- ERROR / permission denied
-- RESET ROLE;

ROLLBACK;
