-- =============================================================================
-- Migration: Signup confirmation resend rate limits
-- Created:   2026-12-02
--
-- PURPOSE
-- -------
-- Application-level atomic rate limiting for signup confirmation email resends.
-- Stores only a one-way email hash — never the raw email.
-- Direct table access is denied; mutations go through a SECURITY DEFINER RPC
-- that serializes concurrent claims with a transaction-scoped advisory lock.
-- =============================================================================

CREATE TABLE public.auth_signup_resend_rate_limits (
  email_hash         TEXT          PRIMARY KEY
    CHECK (char_length(email_hash) BETWEEN 32 AND 128),
  attempt_timestamps TIMESTAMPTZ[] NOT NULL DEFAULT '{}',
  created_at         TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

CREATE TRIGGER auth_signup_resend_rate_limits_updated_at
  BEFORE UPDATE ON public.auth_signup_resend_rate_limits
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

ALTER TABLE public.auth_signup_resend_rate_limits ENABLE ROW LEVEL SECURITY;

-- No policies: anon/authenticated cannot read or write rows directly.
REVOKE ALL ON TABLE public.auth_signup_resend_rate_limits FROM PUBLIC;
REVOKE ALL ON TABLE public.auth_signup_resend_rate_limits FROM anon;
REVOKE ALL ON TABLE public.auth_signup_resend_rate_limits FROM authenticated;
GRANT ALL ON TABLE public.auth_signup_resend_rate_limits TO service_role;

CREATE OR REPLACE FUNCTION public.claim_signup_resend_attempt(p_email_hash TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now          TIMESTAMPTZ := clock_timestamp();
  v_row          public.auth_signup_resend_rate_limits%ROWTYPE;
  v_pruned       TIMESTAMPTZ[] := '{}';
  v_last         TIMESTAMPTZ;
  v_count_15     INT := 0;
  v_count_60     INT := 0;
  v_wait         INT := 0;
  v_oldest_15    TIMESTAMPTZ;
  v_oldest_60    TIMESTAMPTZ;
BEGIN
  IF p_email_hash IS NULL
     OR char_length(p_email_hash) < 32
     OR char_length(p_email_hash) > 128 THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'invalid_hash',
      'retry_after_seconds', 0
    );
  END IF;

  -- Serialize concurrent claims for the same hash inside this transaction.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_email_hash, 0));

  SELECT *
  INTO v_row
  FROM public.auth_signup_resend_rate_limits
  WHERE email_hash = p_email_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    INSERT INTO public.auth_signup_resend_rate_limits (
      email_hash,
      attempt_timestamps
    )
    VALUES (
      p_email_hash,
      ARRAY[v_now]
    );

    RETURN jsonb_build_object(
      'allowed', true,
      'reason', 'ok',
      'retry_after_seconds', 60
    );
  END IF;

  SELECT COALESCE(array_agg(ts ORDER BY ts), '{}')
  INTO v_pruned
  FROM unnest(COALESCE(v_row.attempt_timestamps, '{}')) AS ts
  WHERE ts > v_now - INTERVAL '60 minutes';

  v_count_60 := COALESCE(cardinality(v_pruned), 0);

  IF v_count_60 > 0 THEN
    v_last := v_pruned[v_count_60];
  END IF;

  IF v_last IS NOT NULL AND v_last > v_now - INTERVAL '60 seconds' THEN
    v_wait := CEIL(
      EXTRACT(EPOCH FROM (v_last + INTERVAL '60 seconds' - v_now))
    )::INT;

    UPDATE public.auth_signup_resend_rate_limits
    SET attempt_timestamps = v_pruned,
        updated_at = v_now
    WHERE email_hash = p_email_hash;

    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'cooldown',
      'retry_after_seconds', GREATEST(v_wait, 1)
    );
  END IF;

  SELECT COUNT(*), MIN(ts)
  INTO v_count_15, v_oldest_15
  FROM unnest(v_pruned) AS ts
  WHERE ts > v_now - INTERVAL '15 minutes';

  IF v_count_15 >= 3 THEN
    v_wait := CEIL(
      EXTRACT(EPOCH FROM (v_oldest_15 + INTERVAL '15 minutes' - v_now))
    )::INT;

    UPDATE public.auth_signup_resend_rate_limits
    SET attempt_timestamps = v_pruned,
        updated_at = v_now
    WHERE email_hash = p_email_hash;

    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'window_15m',
      'retry_after_seconds', GREATEST(v_wait, 1)
    );
  END IF;

  IF v_count_60 >= 5 THEN
    v_oldest_60 := v_pruned[1];
    v_wait := CEIL(
      EXTRACT(EPOCH FROM (v_oldest_60 + INTERVAL '60 minutes' - v_now))
    )::INT;

    UPDATE public.auth_signup_resend_rate_limits
    SET attempt_timestamps = v_pruned,
        updated_at = v_now
    WHERE email_hash = p_email_hash;

    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'window_60m',
      'retry_after_seconds', GREATEST(v_wait, 1)
    );
  END IF;

  v_pruned := v_pruned || v_now;

  UPDATE public.auth_signup_resend_rate_limits
  SET attempt_timestamps = v_pruned,
      updated_at = v_now
  WHERE email_hash = p_email_hash;

  RETURN jsonb_build_object(
    'allowed', true,
    'reason', 'ok',
    'retry_after_seconds', 60
  );
END;
$$;

REVOKE ALL ON FUNCTION public.claim_signup_resend_attempt(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_signup_resend_attempt(TEXT) TO anon;
GRANT EXECUTE ON FUNCTION public.claim_signup_resend_attempt(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.claim_signup_resend_attempt(TEXT) TO service_role;
