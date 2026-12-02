-- Manual / CI Postgres suite for signup resend rate-limit RPCs.
-- Requires migration 20261202000001_signup_resend_rate_limits.sql applied.
-- Run as a superuser/service_role capable role, then verify anon is denied.
--
-- This file is NOT executed by Vitest in the Cloud Agent environment.

BEGIN;

-- Independent hashes
SELECT public.claim_signup_resend_attempt(
  repeat('a', 64)
) AS first_a; -- allowed=true + attempt_id

SELECT public.claim_signup_resend_attempt(
  repeat('b', 64)
) AS first_b; -- allowed=true + attempt_id

-- Cooldown on same hash
SELECT public.claim_signup_resend_attempt(
  repeat('a', 64)
) ->> 'reason' AS second_a_reason; -- cooldown

-- Delayed-A / newer-B concurrency:
-- Simulate two reservations for hash c, then release only A's id.
-- B must remain.
WITH claim_a AS (
  SELECT public.claim_signup_resend_attempt(repeat('c', 64)) AS payload
),
seed_b AS (
  -- Directly append a second reservation to emulate B claiming after cooldown.
  UPDATE public.auth_signup_resend_rate_limits
  SET attempts = attempts || jsonb_build_array(
    jsonb_build_object(
      'id', '11111111-1111-4111-8111-111111111111',
      'at', to_jsonb(clock_timestamp() + INTERVAL '61 seconds')
    )
  )
  WHERE email_hash = repeat('c', 64)
  RETURNING email_hash
),
release_a AS (
  SELECT public.release_signup_resend_attempt(
    repeat('c', 64),
    ((SELECT payload FROM claim_a) ->> 'attempt_id')::uuid
  ) AS payload
)
SELECT
  (SELECT payload ->> 'released' FROM release_a) AS released_a,
  (
    SELECT COUNT(*)
    FROM public.auth_signup_resend_rate_limits r,
         jsonb_array_elements(r.attempts) elem
    WHERE r.email_hash = repeat('c', 64)
      AND elem ->> 'id' = '11111111-1111-4111-8111-111111111111'
  ) AS b_still_present; -- expect released_a=true, b_still_present=1

-- Releasing an unknown id must not mutate other reservations
SELECT public.release_signup_resend_attempt(
  repeat('c', 64),
  '22222222-2222-4222-8222-222222222222'::uuid
) ->> 'released' AS released_unknown; -- false

-- Direct table access as anon must fail (run separately under anon role):
-- SET ROLE anon;
-- SELECT * FROM public.auth_signup_resend_rate_limits;  -- ERROR
-- SELECT public.claim_signup_resend_attempt(repeat('d', 64)); -- ERROR / permission denied
-- SELECT public.release_signup_resend_attempt(repeat('d', 64), gen_random_uuid()); -- ERROR
-- RESET ROLE;

ROLLBACK;
