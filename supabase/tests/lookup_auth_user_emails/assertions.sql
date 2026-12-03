-- Failures raise an exception. Executed after the migration on PostgreSQL 15.

DO $$
BEGIN
  IF current_setting('server_version_num')::integer < 150000
     OR current_setting('server_version_num')::integer >= 160000 THEN
    RAISE EXCEPTION 'expected PostgreSQL 15, got %', current_setting('server_version');
  END IF;
END $$;

DO $$
DECLARE
  v_result TEXT;
BEGIN
  SELECT pg_get_function_result(p.oid)
  INTO v_result
  FROM pg_proc AS p
  JOIN pg_namespace AS n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = 'lookup_auth_user_emails'
    AND pg_get_function_identity_arguments(p.oid) = 'p_user_ids uuid[]'
    AND p.prosecdef
    AND EXISTS (
      SELECT 1
      FROM unnest(p.proconfig) AS cfg
      WHERE cfg = 'search_path=pg_catalog, pg_temp'
    );

  IF v_result IS NULL
     OR v_result NOT LIKE 'TABLE(user_id uuid, email text, email_confirmed_at %'
     OR v_result ILIKE '%password%'
     OR v_result ILIKE '%token%'
     OR v_result ILIKE '%meta%' THEN
    RAISE EXCEPTION 'lookup function signature or result type mismatch: %', v_result;
  END IF;

  IF has_function_privilege(
       'service_role',
       'public.lookup_auth_user_emails(uuid[])',
       'EXECUTE'
     ) IS NOT TRUE THEN
    RAISE EXCEPTION 'service_role cannot execute lookup_auth_user_emails';
  END IF;

  IF has_function_privilege('public', 'public.lookup_auth_user_emails(uuid[])', 'EXECUTE')
     OR has_function_privilege('anon', 'public.lookup_auth_user_emails(uuid[])', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.lookup_auth_user_emails(uuid[])', 'EXECUTE') THEN
    RAISE EXCEPTION 'lookup_auth_user_emails is executable by PUBLIC, anon, or authenticated';
  END IF;

  IF has_table_privilege('service_role', 'auth.users', 'SELECT')
     OR has_table_privilege('anon', 'auth.users', 'SELECT')
     OR has_table_privilege('authenticated', 'auth.users', 'SELECT') THEN
    RAISE EXCEPTION 'auth.users is directly selectable by an application role';
  END IF;
END $$;

DO $$
BEGIN
  BEGIN
    EXECUTE 'SET LOCAL ROLE anon';
    PERFORM *
    FROM public.lookup_auth_user_emails(ARRAY[]::uuid[]);
    RAISE EXCEPTION 'anon executed lookup_auth_user_emails';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
END $$;

DO $$
BEGIN
  BEGIN
    EXECUTE 'SET LOCAL ROLE authenticated';
    PERFORM *
    FROM public.lookup_auth_user_emails(ARRAY[]::uuid[]);
    RAISE EXCEPTION 'authenticated executed lookup_auth_user_emails';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
END $$;

DO $$
DECLARE
  v_count INTEGER;
BEGIN
  EXECUTE 'SET LOCAL ROLE service_role';

  SELECT count(*)
  INTO v_count
  FROM public.lookup_auth_user_emails(NULL);
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'null input returned % rows', v_count;
  END IF;

  SELECT count(*)
  INTO v_count
  FROM public.lookup_auth_user_emails(ARRAY[]::uuid[]);
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'empty input returned % rows', v_count;
  END IF;

  SELECT count(*)
  INTO v_count
  FROM public.lookup_auth_user_emails(ARRAY[
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  ]::uuid[]);
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'duplicate ids returned % rows', v_count;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.lookup_auth_user_emails(ARRAY[
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
    ]::uuid[]) AS result
    WHERE result.user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
      AND result.email = 'ada@example.com'
      AND result.email_confirmed_at = '2026-12-01 10:00:00+00'
  ) THEN
    RAISE EXCEPTION 'confirmed owner email was not returned';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.lookup_auth_user_emails(ARRAY[
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
    ]::uuid[]) AS result
    WHERE result.user_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
      AND result.email = 'grace@example.com'
      AND result.email_confirmed_at IS NULL
  ) THEN
    RAISE EXCEPTION 'unconfirmed owner email was not returned';
  END IF;

  SELECT count(*)
  INTO v_count
  FROM public.lookup_auth_user_emails(ARRAY[
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
  ]::uuid[]) AS result
  WHERE result.user_id = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'unknown user id was returned';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.lookup_auth_user_emails(ARRAY[
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
    ]::uuid[]) AS result
    WHERE result.email::text LIKE '%secret-hash%'
       OR result.email::text LIKE '%confirm-token%'
       OR result.email::text LIKE '%full_name%'
  ) THEN
    RAISE EXCEPTION 'lookup result included a secret or metadata value';
  END IF;
END $$;
