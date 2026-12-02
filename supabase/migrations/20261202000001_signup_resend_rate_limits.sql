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
--
-- ATTEMPT IDENTITY
-- ----------------
-- Each reservation is stored as {"id": "<uuid>", "at": "<timestamptz>"} so a
-- delayed failure can release only its own attempt without removing a newer
-- concurrent reservation.
-- =============================================================================

CREATE TABLE public.auth_signup_resend_rate_limits (
  email_hash  TEXT        PRIMARY KEY
    CHECK (char_length(email_hash) BETWEEN 32 AND 128),
  attempts    JSONB       NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(attempts) = 'array'),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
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
  v_pruned         JSONB := '[]'::jsonb;
  v_attempt_id     UUID := gen_random_uuid();
  v_attempt        JSONB;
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

  v_attempt := jsonb_build_object(
    'id', v_attempt_id::text,
    'at', v_now
  );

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
      attempts
    )
    VALUES (
      p_email_hash,
      jsonb_build_array(v_attempt)
    );

    UPDATE public.auth_signup_resend_global_guard
    SET new_hash_count = new_hash_count + 1,
        updated_at = v_now
    WHERE id = 1;

    RETURN jsonb_build_object(
      'allowed', true,
      'reason', 'ok',
      'retry_after_seconds', 60,
      'attempt_id', v_attempt_id::text
    );
  END IF;

  SELECT COALESCE(
    jsonb_agg(elem ORDER BY (elem ->> 'at')::timestamptz),
    '[]'::jsonb
  )
  INTO v_pruned
  FROM jsonb_array_elements(COALESCE(v_row.attempts, '[]'::jsonb)) AS elem
  WHERE (elem ->> 'at')::timestamptz > v_now - INTERVAL '60 minutes';

  v_count_60 := COALESCE(jsonb_array_length(v_pruned), 0);

  IF v_count_60 > 0 THEN
    v_last := (v_pruned -> (v_count_60 - 1) ->> 'at')::timestamptz;
  END IF;

  IF v_last IS NOT NULL AND v_last > v_now - INTERVAL '60 seconds' THEN
    v_wait := CEIL(
      EXTRACT(EPOCH FROM (v_last + INTERVAL '60 seconds' - v_now))
    )::INT;

    UPDATE public.auth_signup_resend_rate_limits
    SET attempts = v_pruned,
        updated_at = v_now
    WHERE email_hash = p_email_hash;

    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'cooldown',
      'retry_after_seconds', GREATEST(v_wait, 1)
    );
  END IF;

  SELECT COUNT(*), MIN((elem ->> 'at')::timestamptz)
  INTO v_count_15, v_oldest_15
  FROM jsonb_array_elements(v_pruned) AS elem
  WHERE (elem ->> 'at')::timestamptz > v_now - INTERVAL '15 minutes';

  IF v_count_15 >= 3 THEN
    v_wait := CEIL(
      EXTRACT(EPOCH FROM (v_oldest_15 + INTERVAL '15 minutes' - v_now))
    )::INT;

    UPDATE public.auth_signup_resend_rate_limits
    SET attempts = v_pruned,
        updated_at = v_now
    WHERE email_hash = p_email_hash;

    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'window_15m',
      'retry_after_seconds', GREATEST(v_wait, 1)
    );
  END IF;

  IF v_count_60 >= 5 THEN
    v_oldest_60 := (v_pruned -> 0 ->> 'at')::timestamptz;
    v_wait := CEIL(
      EXTRACT(EPOCH FROM (v_oldest_60 + INTERVAL '60 minutes' - v_now))
    )::INT;

    UPDATE public.auth_signup_resend_rate_limits
    SET attempts = v_pruned,
        updated_at = v_now
    WHERE email_hash = p_email_hash;

    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'window_60m',
      'retry_after_seconds', GREATEST(v_wait, 1)
    );
  END IF;

  v_pruned := v_pruned || jsonb_build_array(v_attempt);

  UPDATE public.auth_signup_resend_rate_limits
  SET attempts = v_pruned,
      updated_at = v_now
  WHERE email_hash = p_email_hash;

  RETURN jsonb_build_object(
    'allowed', true,
    'reason', 'ok',
    'retry_after_seconds', 60,
    'attempt_id', v_attempt_id::text
  );
END;
$$;

-- Release only the matching attempt ID. Never pop "latest" — a delayed
-- failure must not remove a newer concurrent reservation.
CREATE OR REPLACE FUNCTION public.release_signup_resend_attempt(
  p_email_hash TEXT,
  p_attempt_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row      public.auth_signup_resend_rate_limits%ROWTYPE;
  v_before   INT;
  v_after    JSONB;
  v_after_n  INT;
BEGIN
  IF p_email_hash IS NULL
     OR p_email_hash !~ '^[a-f0-9]{64}$'
     OR p_attempt_id IS NULL THEN
    RETURN jsonb_build_object('released', false, 'reason', 'invalid_args');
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

  v_before := COALESCE(jsonb_array_length(v_row.attempts), 0);

  SELECT COALESCE(jsonb_agg(elem), '[]'::jsonb)
  INTO v_after
  FROM jsonb_array_elements(COALESCE(v_row.attempts, '[]'::jsonb)) AS elem
  WHERE (elem ->> 'id') IS DISTINCT FROM p_attempt_id::text;

  v_after_n := COALESCE(jsonb_array_length(v_after), 0);

  IF v_after_n = v_before THEN
    RETURN jsonb_build_object('released', false, 'reason', 'not_found');
  END IF;

  UPDATE public.auth_signup_resend_rate_limits
  SET attempts = v_after,
      updated_at = clock_timestamp()
  WHERE email_hash = p_email_hash;

  RETURN jsonb_build_object('released', true, 'reason', 'ok');
END;
$$;

REVOKE ALL ON FUNCTION public.claim_signup_resend_attempt(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.claim_signup_resend_attempt(TEXT) FROM anon;
REVOKE ALL ON FUNCTION public.claim_signup_resend_attempt(TEXT) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.claim_signup_resend_attempt(TEXT) TO service_role;

-- Drop any legacy "pop latest" signature if present from earlier revisions.
DROP FUNCTION IF EXISTS public.release_signup_resend_attempt(TEXT);
REVOKE ALL ON FUNCTION public.release_signup_resend_attempt(TEXT, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.release_signup_resend_attempt(TEXT, UUID) FROM anon;
REVOKE ALL ON FUNCTION public.release_signup_resend_attempt(TEXT, UUID) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.release_signup_resend_attempt(TEXT, UUID) TO service_role;
