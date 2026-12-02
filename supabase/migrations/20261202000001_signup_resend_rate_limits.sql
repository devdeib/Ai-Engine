-- =============================================================================
-- Migration: Signup confirmation resend rate limits
-- Created:   2026-12-02
--
-- PURPOSE
-- -------
-- Application-level atomic rate limiting for signup confirmation email resends.
-- Stores only a one-way email hash — never the raw email.
--
-- ABUSE RESISTANCE
-- ----------------
-- claim/release RPCs are executable by service_role ONLY (not anon).
-- The Next.js server calls them via the admin client after cookie binding.
-- A global new-hash guard caps distinct-hash inserts per 15 minutes.
-- Stale rows are pruned opportunistically during claim.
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

-- Single-row guard limiting how many new distinct hashes can be inserted.
CREATE TABLE public.auth_signup_resend_global_guard (
  id                 SMALLINT    PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  window_started_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  new_hash_count     INTEGER     NOT NULL DEFAULT 0
    CHECK (new_hash_count >= 0),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.auth_signup_resend_global_guard (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.auth_signup_resend_rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auth_signup_resend_global_guard ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.auth_signup_resend_rate_limits FROM PUBLIC;
REVOKE ALL ON TABLE public.auth_signup_resend_rate_limits FROM anon;
REVOKE ALL ON TABLE public.auth_signup_resend_rate_limits FROM authenticated;
GRANT ALL ON TABLE public.auth_signup_resend_rate_limits TO service_role;

REVOKE ALL ON TABLE public.auth_signup_resend_global_guard FROM PUBLIC;
REVOKE ALL ON TABLE public.auth_signup_resend_global_guard FROM anon;
REVOKE ALL ON TABLE public.auth_signup_resend_global_guard FROM authenticated;
GRANT ALL ON TABLE public.auth_signup_resend_global_guard TO service_role;

CREATE OR REPLACE FUNCTION public.claim_signup_resend_attempt(p_email_hash TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now            TIMESTAMPTZ := clock_timestamp();
  v_row            public.auth_signup_resend_rate_limits%ROWTYPE;
  v_pruned         TIMESTAMPTZ[] := '{}';
  v_last           TIMESTAMPTZ;
  v_count_15       INT := 0;
  v_count_60       INT := 0;
  v_wait           INT := 0;
  v_oldest_15      TIMESTAMPTZ;
  v_oldest_60      TIMESTAMPTZ;
  v_guard          public.auth_signup_resend_global_guard%ROWTYPE;
  v_new_hash_cap   INT := 120; -- max new distinct hashes / 15 minutes
BEGIN
  IF p_email_hash IS NULL
     OR p_email_hash !~ '^[a-f0-9]{64}$' THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'invalid_hash',
      'retry_after_seconds', 0
    );
  END IF;

  -- Opportunistic retention: drop rows idle for > 2 days.
  DELETE FROM public.auth_signup_resend_rate_limits
  WHERE updated_at < v_now - INTERVAL '2 days';

  -- Serialize concurrent claims for the same hash inside this transaction.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_email_hash, 0));

  SELECT *
  INTO v_row
  FROM public.auth_signup_resend_rate_limits
  WHERE email_hash = p_email_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    -- Global guard for new distinct hashes (defense in depth).
    SELECT *
    INTO v_guard
    FROM public.auth_signup_resend_global_guard
    WHERE id = 1
    FOR UPDATE;

    IF v_guard.window_started_at <= v_now - INTERVAL '15 minutes' THEN
      UPDATE public.auth_signup_resend_global_guard
      SET window_started_at = v_now,
          new_hash_count = 0,
          updated_at = v_now
      WHERE id = 1
      RETURNING * INTO v_guard;
    END IF;

    IF v_guard.new_hash_count >= v_new_hash_cap THEN
      RETURN jsonb_build_object(
        'allowed', false,
        'reason', 'global_limit',
        'retry_after_seconds', GREATEST(
          CEIL(
            EXTRACT(
              EPOCH FROM (v_guard.window_started_at + INTERVAL '15 minutes' - v_now)
            )
          )::INT,
          1
        )
      );
    END IF;

    INSERT INTO public.auth_signup_resend_rate_limits (
      email_hash,
      attempt_timestamps
    )
    VALUES (
      p_email_hash,
      ARRAY[v_now]
    );

    UPDATE public.auth_signup_resend_global_guard
    SET new_hash_count = new_hash_count + 1,
        updated_at = v_now
    WHERE id = 1;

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

-- Release the most recent claim when the Auth provider call fails before a
-- completed Auth response (transport/unexpected errors). Completed Auth
-- responses — including anti-enumeration and provider rate limits — keep the
-- consumed attempt so concurrency cannot bypass limits by failing closed late.
CREATE OR REPLACE FUNCTION public.release_signup_resend_attempt(p_email_hash TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row      public.auth_signup_resend_rate_limits%ROWTYPE;
  v_attempts TIMESTAMPTZ[];
  v_len      INT;
BEGIN
  IF p_email_hash IS NULL
     OR p_email_hash !~ '^[a-f0-9]{64}$' THEN
    RETURN jsonb_build_object('released', false, 'reason', 'invalid_hash');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_email_hash, 0));

  SELECT *
  INTO v_row
  FROM public.auth_signup_resend_rate_limits
  WHERE email_hash = p_email_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('released', false, 'reason', 'not_found');
  END IF;

  v_attempts := COALESCE(v_row.attempt_timestamps, '{}');
  v_len := COALESCE(cardinality(v_attempts), 0);

  IF v_len = 0 THEN
    RETURN jsonb_build_object('released', false, 'reason', 'empty');
  END IF;

  v_attempts := v_attempts[1:v_len - 1];

  UPDATE public.auth_signup_resend_rate_limits
  SET attempt_timestamps = v_attempts,
      updated_at = clock_timestamp()
  WHERE email_hash = p_email_hash;

  RETURN jsonb_build_object('released', true, 'reason', 'ok');
END;
$$;

REVOKE ALL ON FUNCTION public.claim_signup_resend_attempt(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.claim_signup_resend_attempt(TEXT) FROM anon;
REVOKE ALL ON FUNCTION public.claim_signup_resend_attempt(TEXT) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.claim_signup_resend_attempt(TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.release_signup_resend_attempt(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.release_signup_resend_attempt(TEXT) FROM anon;
REVOKE ALL ON FUNCTION public.release_signup_resend_attempt(TEXT) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.release_signup_resend_attempt(TEXT) TO service_role;
