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
    AND p.proname = 'lookup_organization_member_counts'
    AND pg_get_function_identity_arguments(p.oid) = 'p_organization_ids uuid[]'
    AND NOT p.prosecdef
    AND EXISTS (
      SELECT 1
      FROM unnest(p.proconfig) AS cfg
      WHERE cfg = 'search_path=pg_catalog, pg_temp'
    );

  IF v_result IS NULL
     OR v_result <> 'TABLE(organization_id uuid, member_count bigint)' THEN
    RAISE EXCEPTION 'member count function signature or result type mismatch: %', v_result;
  END IF;

  IF v_result ILIKE '%user_id%'
     OR v_result ILIKE '%email%'
     OR v_result ILIKE '%role%' THEN
    RAISE EXCEPTION 'member count function exposes personal columns: %', v_result;
  END IF;

  IF has_function_privilege(
       'service_role',
       'public.lookup_organization_member_counts(uuid[])',
       'EXECUTE'
     ) IS NOT TRUE THEN
    RAISE EXCEPTION 'service_role cannot execute lookup_organization_member_counts';
  END IF;

  IF has_function_privilege('public', 'public.lookup_organization_member_counts(uuid[])', 'EXECUTE')
     OR has_function_privilege('anon', 'public.lookup_organization_member_counts(uuid[])', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.lookup_organization_member_counts(uuid[])', 'EXECUTE') THEN
    RAISE EXCEPTION 'lookup_organization_member_counts is executable by PUBLIC, anon, or authenticated';
  END IF;

  IF has_table_privilege('service_role', 'public.organization_members', 'SELECT') IS NOT TRUE THEN
    RAISE EXCEPTION 'service_role lacks SELECT required for SECURITY INVOKER';
  END IF;
END $$;

DO $$
BEGIN
  BEGIN
    EXECUTE 'SET LOCAL ROLE anon';
    PERFORM *
    FROM public.lookup_organization_member_counts(ARRAY[]::uuid[]);
    RAISE EXCEPTION 'anon executed lookup_organization_member_counts';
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
    FROM public.lookup_organization_member_counts(ARRAY[]::uuid[]);
    RAISE EXCEPTION 'authenticated executed lookup_organization_member_counts';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
END $$;

DO $$
DECLARE
  v_count INTEGER;
  v_members BIGINT;
BEGIN
  EXECUTE 'SET LOCAL ROLE service_role';

  SELECT count(*)
  INTO v_count
  FROM public.lookup_organization_member_counts(NULL);
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'null input returned % rows', v_count;
  END IF;

  SELECT count(*)
  INTO v_count
  FROM public.lookup_organization_member_counts(ARRAY[]::uuid[]);
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'empty input returned % rows', v_count;
  END IF;

  SELECT count(*)
  INTO v_count
  FROM public.lookup_organization_member_counts(ARRAY[
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  ]::uuid[]);
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'duplicate organization ids returned % rows', v_count;
  END IF;

  SELECT member_count
  INTO v_members
  FROM public.lookup_organization_member_counts(ARRAY[
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
  ]::uuid[]) AS result
  WHERE result.organization_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  IF v_members IS DISTINCT FROM 3 THEN
    RAISE EXCEPTION 'first organization count was %', v_members;
  END IF;

  SELECT member_count
  INTO v_members
  FROM public.lookup_organization_member_counts(ARRAY[
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
  ]::uuid[]) AS result
  WHERE result.organization_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  IF v_members IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'second organization count was %', v_members;
  END IF;

  SELECT count(*)
  INTO v_count
  FROM public.lookup_organization_member_counts(ARRAY[
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
  ]::uuid[]) AS result
  WHERE result.organization_id IN (
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
  );
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'zero-member or unknown organization produced % rows', v_count;
  END IF;
END $$;
