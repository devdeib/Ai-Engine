-- Executed against PostgreSQL after the bootstrap migration has been applied.
-- Failures raise an exception. This file does not inspect migration source text.

DO $$
BEGIN
  IF current_setting('server_version_num')::integer < 150000
     OR current_setting('server_version_num')::integer >= 160000 THEN
    RAISE EXCEPTION 'expected PostgreSQL 15, got %', current_setting('server_version');
  END IF;
END $$;

DO $$
DECLARE
  v_user UUID := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  v_count INTEGER;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_proc AS p
    JOIN pg_namespace AS n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'bootstrap_first_platform_admin'
      AND pg_get_function_identity_arguments(p.oid) = 'p_user_id uuid'
      AND p.prosecdef
      AND EXISTS (
        SELECT 1
        FROM unnest(p.proconfig) AS cfg
        WHERE cfg = 'search_path=pg_catalog, pg_temp'
      )
  ) THEN
    RAISE EXCEPTION 'bootstrap function signature, owner security, or search_path mismatch';
  END IF;

  IF has_function_privilege(
       'service_role',
       'public.bootstrap_first_platform_admin(uuid)',
       'EXECUTE'
     ) IS NOT TRUE THEN
    RAISE EXCEPTION 'service_role cannot execute bootstrap_first_platform_admin';
  END IF;

  IF has_function_privilege(
       'public',
       'public.bootstrap_first_platform_admin(uuid)',
       'EXECUTE'
     ) THEN
    RAISE EXCEPTION 'PUBLIC can execute bootstrap_first_platform_admin';
  END IF;

  IF has_function_privilege(
       'anon',
       'public.bootstrap_first_platform_admin(uuid)',
       'EXECUTE'
     ) THEN
    RAISE EXCEPTION 'anon can execute bootstrap_first_platform_admin';
  END IF;

  IF has_function_privilege(
       'authenticated',
       'public.bootstrap_first_platform_admin(uuid)',
       'EXECUTE'
     ) THEN
    RAISE EXCEPTION 'authenticated can execute bootstrap_first_platform_admin';
  END IF;

  IF has_table_privilege('service_role', 'public.platform_admins', 'SELECT') IS NOT TRUE
     OR has_table_privilege('service_role', 'public.platform_admin_events', 'SELECT') IS NOT TRUE THEN
    RAISE EXCEPTION 'service_role SELECT was revoked';
  END IF;

  IF has_table_privilege('service_role', 'public.platform_admins', 'INSERT')
     OR has_table_privilege('service_role', 'public.platform_admins', 'UPDATE')
     OR has_table_privilege('service_role', 'public.platform_admins', 'DELETE')
     OR has_table_privilege('service_role', 'public.platform_admin_events', 'INSERT')
     OR has_table_privilege('service_role', 'public.platform_admin_events', 'UPDATE')
     OR has_table_privilege('service_role', 'public.platform_admin_events', 'DELETE') THEN
    RAISE EXCEPTION 'service_role still has a direct write privilege';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_class AS c
    JOIN pg_namespace AS n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname IN ('platform_admins', 'platform_admin_events')
      AND c.relrowsecurity
    GROUP BY n.nspname
    HAVING count(*) = 2
  ) THEN
    RAISE EXCEPTION 'RLS is not enabled on both platform-admin tables';
  END IF;

  INSERT INTO auth.users (id) VALUES (v_user);

  BEGIN
    EXECUTE 'SET LOCAL ROLE service_role';
    INSERT INTO public.platform_admins (user_id) VALUES (v_user);
    RAISE EXCEPTION 'service_role INSERT into platform_admins succeeded';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  BEGIN
    EXECUTE 'SET LOCAL ROLE service_role';
    UPDATE public.platform_admins SET notes = 'x';
    RAISE EXCEPTION 'service_role UPDATE on platform_admins succeeded';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  BEGIN
    EXECUTE 'SET LOCAL ROLE service_role';
    DELETE FROM public.platform_admins;
    RAISE EXCEPTION 'service_role DELETE on platform_admins succeeded';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  BEGIN
    EXECUTE 'SET LOCAL ROLE service_role';
    INSERT INTO public.platform_admin_events (action, target_user_id)
    VALUES ('bootstrap', v_user);
    RAISE EXCEPTION 'service_role INSERT into platform_admin_events succeeded';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  BEGIN
    EXECUTE 'SET LOCAL ROLE service_role';
    UPDATE public.platform_admin_events SET action = 'grant_admin';
    RAISE EXCEPTION 'service_role UPDATE on platform_admin_events succeeded';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  BEGIN
    EXECUTE 'SET LOCAL ROLE service_role';
    DELETE FROM public.platform_admin_events;
    RAISE EXCEPTION 'service_role DELETE on platform_admin_events succeeded';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  BEGIN
    EXECUTE 'SET LOCAL ROLE service_role';
    PERFORM count(*) FROM public.platform_admins;
    PERFORM count(*) FROM public.platform_admin_events;
  EXCEPTION
    WHEN insufficient_privilege THEN
      RAISE EXCEPTION 'service_role SELECT was denied';
  END;

  BEGIN
    EXECUTE 'SET LOCAL ROLE anon';
    PERFORM public.bootstrap_first_platform_admin(v_user);
    RAISE EXCEPTION 'anon executed bootstrap_first_platform_admin';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  BEGIN
    EXECUTE 'SET LOCAL ROLE authenticated';
    PERFORM public.bootstrap_first_platform_admin(v_user);
    RAISE EXCEPTION 'authenticated executed bootstrap_first_platform_admin';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  BEGIN
    EXECUTE 'SET LOCAL ROLE bootstrap_public_probe';
    PERFORM public.bootstrap_first_platform_admin(v_user);
    RAISE EXCEPTION 'PUBLIC privileges executed bootstrap_first_platform_admin';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  EXECUTE 'RESET ROLE';

  SELECT count(*) INTO v_count FROM public.platform_admins;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'direct write denial left % platform_admins rows', v_count;
  END IF;

  SELECT count(*) INTO v_count FROM public.platform_admin_events;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'direct write denial left % platform_admin_events rows', v_count;
  END IF;
END $$;

DO $$
DECLARE
  v_user_a UUID := '11111111-1111-4111-8111-111111111111';
  v_user_b UUID := '22222222-2222-4222-8222-222222222222';
  v_first JSONB;
  v_second JSONB;
  v_third JSONB;
  v_admins INTEGER;
  v_events INTEGER;
BEGIN
  INSERT INTO auth.users (id) VALUES (v_user_a), (v_user_b);

  EXECUTE 'SET LOCAL ROLE service_role';
  v_first := public.bootstrap_first_platform_admin(v_user_a);
  v_second := public.bootstrap_first_platform_admin(v_user_a);
  v_third := public.bootstrap_first_platform_admin(v_user_b);
  EXECUTE 'RESET ROLE';

  IF COALESCE((v_first ->> 'ok')::boolean, false) IS NOT TRUE
     OR COALESCE((v_first ->> 'idempotent')::boolean, true) IS NOT FALSE THEN
    RAISE EXCEPTION 'first bootstrap failed: %', v_first;
  END IF;

  IF COALESCE((v_second ->> 'ok')::boolean, false) IS NOT TRUE
     OR COALESCE((v_second ->> 'idempotent')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'repeat bootstrap was not idempotent: %', v_second;
  END IF;

  IF COALESCE((v_third ->> 'ok')::boolean, true) IS NOT FALSE
     OR v_third -> 'error' ->> 'code' IS DISTINCT FROM 'ALREADY_BOOTSTRAPPED' THEN
    RAISE EXCEPTION 'different user was not rejected: %', v_third;
  END IF;

  SELECT count(*) INTO v_admins FROM public.platform_admins;
  SELECT count(*) INTO v_events
  FROM public.platform_admin_events
  WHERE action = 'bootstrap';

  IF v_admins <> 1 OR v_events <> 1 THEN
    RAISE EXCEPTION 'expected 1 admin and 1 bootstrap event, got % / %', v_admins, v_events;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.platform_admins
    WHERE user_id = v_user_a
      AND created_by_user_id = v_user_a
  ) THEN
    RAISE EXCEPTION 'platform admin identity mismatch';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.platform_admin_events
    WHERE action = 'bootstrap'
      AND actor_user_id = v_user_a
      AND target_user_id = v_user_a
  ) THEN
    RAISE EXCEPTION 'bootstrap audit identity mismatch';
  END IF;
END $$;
