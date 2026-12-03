-- Executes the replacement policies as authenticated and service_role.
-- JWT subject is request.jwt.claims.sub, the same claim PostgREST sets.

CREATE OR REPLACE FUNCTION pg_temp.visible_leads(p_user UUID)
RETURNS INTEGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_count INTEGER;
BEGIN
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object('sub', p_user)::text,
    true
  );
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT count(*) INTO v_count FROM public.leads;
  EXECUTE 'RESET ROLE';
  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION pg_temp.visible_lead(
  p_user UUID,
  p_lead UUID
)
RETURNS INTEGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_count INTEGER;
BEGIN
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object('sub', p_user)::text,
    true
  );
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT count(*) INTO v_count FROM public.leads WHERE id = p_lead;
  EXECUTE 'RESET ROLE';
  RETURN v_count;
END;
$$;

DO $$
DECLARE
  owner_active UUID := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
  outsider UUID := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
  member_suspended UUID := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
  member_pending UUID := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4';
  member_expired UUID := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5';
  member_missing UUID := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6';
  member_deleted UUID := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa7';
  owner_other UUID := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa8';
  agent_pilot UUID := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa9';
  lead_active UUID := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
  lead_pilot UUID := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2';
  lead_suspended UUID := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3';
  lead_pending UUID := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb4';
  lead_expired UUID := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb5';
  lead_missing UUID := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb6';
  lead_deleted UUID := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb7';
  lead_other UUID := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb8';
  lead_none UUID := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb9';
  org_active UUID := '11111111-1111-4111-8111-111111111111';
  org_suspended UUID := '33333333-3333-4333-8333-333333333333';
  org_deleted UUID := '77777777-7777-4777-8777-777777777777';
  missing_policies TEXT;
  unexpected_policies TEXT;
  v_rows INTEGER;
BEGIN
  IF pg_temp.visible_lead(owner_active, lead_active) <> 1 THEN
    RAISE EXCEPTION 'active member was denied';
  END IF;
  IF pg_temp.visible_lead(agent_pilot, lead_pilot) <> 1 THEN
    RAISE EXCEPTION 'active pilot_free member was denied';
  END IF;
  IF pg_temp.visible_lead(outsider, lead_active) <> 0 THEN
    RAISE EXCEPTION 'non-member was allowed';
  END IF;
  IF pg_temp.visible_lead(member_suspended, lead_suspended) <> 0 THEN
    RAISE EXCEPTION 'suspended member was allowed';
  END IF;
  IF pg_temp.visible_lead(member_pending, lead_pending) <> 0 THEN
    RAISE EXCEPTION 'pending member was allowed';
  END IF;
  IF pg_temp.visible_lead(member_expired, lead_expired) <> 0 THEN
    RAISE EXCEPTION 'expired member was allowed';
  END IF;
  IF pg_temp.visible_lead(member_missing, lead_missing) <> 0 THEN
    RAISE EXCEPTION 'member without an entitlement was allowed';
  END IF;
  IF pg_temp.visible_lead(member_deleted, lead_deleted) <> 0 THEN
    RAISE EXCEPTION 'soft-deleted organization member was allowed';
  END IF;
  IF pg_temp.visible_lead(owner_other, lead_active) <> 0 THEN
    RAISE EXCEPTION 'another tenant was allowed';
  END IF;
  IF pg_temp.visible_lead(owner_active, lead_other) <> 0 THEN
    RAISE EXCEPTION 'active member saw another tenant lead';
  END IF;
  IF pg_temp.visible_lead(owner_active, lead_none) <> 0 THEN
    RAISE EXCEPTION 'invalid access source was allowed';
  END IF;
  IF pg_temp.visible_leads(owner_active) <> 1 THEN
    RAISE EXCEPTION 'active owner should see only the active manual_grant lead';
  END IF;

  PERFORM set_config(
    'request.jwt.claims',
    json_build_object('sub', owner_active)::text,
    true
  );
  EXECUTE 'SET LOCAL ROLE authenticated';
  IF (
    SELECT count(*)
    FROM public.organizations
    WHERE id = org_active
  ) <> 1 THEN
    RAISE EXCEPTION 'active member could not read the organization';
  END IF;
  IF (
    SELECT count(*)
    FROM public.organizations
    WHERE id = org_suspended
  ) <> 0 THEN
    RAISE EXCEPTION 'active member read a suspended organization';
  END IF;
  IF (
    SELECT count(*)
    FROM public.messages
    WHERE organization_id = org_active
  ) <> 1 THEN
    RAISE EXCEPTION 'active member could not read a message';
  END IF;
  IF (
    SELECT count(*)
    FROM public.messages
    WHERE organization_id = org_suspended
  ) <> 0 THEN
    RAISE EXCEPTION 'active member read a suspended organization message';
  END IF;
  BEGIN
    INSERT INTO public.leads (id, organization_id)
    VALUES ('dddddddd-dddd-4ddd-8ddd-ddddddddddd1', org_active);
  EXCEPTION
    WHEN insufficient_privilege THEN
      RAISE EXCEPTION 'active owner insert was denied';
  END;
  BEGIN
    INSERT INTO public.leads (id, organization_id)
    VALUES ('dddddddd-dddd-4ddd-8ddd-ddddddddddd3', org_suspended);
    RAISE EXCEPTION 'suspended organization insert was allowed';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
  EXECUTE 'RESET ROLE';

  PERFORM set_config(
    'request.jwt.claims',
    json_build_object('sub', agent_pilot)::text,
    true
  );
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN
    INSERT INTO public.channel_accounts (id, organization_id)
    VALUES (
      'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1',
      '22222222-2222-4222-8222-222222222222'
    );
    RAISE EXCEPTION 'agent channel-account insert was allowed';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
  EXECUTE 'RESET ROLE';

  PERFORM set_config(
    'request.jwt.claims',
    json_build_object('sub', owner_active)::text,
    true
  );
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN
    INSERT INTO public.channel_accounts (id, organization_id)
    VALUES (
      'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2',
      org_active
    );
  EXCEPTION
    WHEN insufficient_privilege THEN
      RAISE EXCEPTION 'owner channel-account insert was denied';
  END;

  UPDATE public.leads
  SET organization_id = org_active
  WHERE id = lead_active;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'active owner update of the same organization was denied';
  END IF;

  BEGIN
    UPDATE public.leads
    SET organization_id = org_suspended
    WHERE id = lead_active;
    RAISE EXCEPTION 'update into a suspended organization was allowed';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  IF (
    SELECT organization_id FROM public.leads WHERE id = lead_active
  ) IS DISTINCT FROM org_active THEN
    RAISE EXCEPTION 'rejected update changed the lead organization';
  END IF;
  EXECUTE 'RESET ROLE';

  PERFORM set_config(
    'request.jwt.claims',
    json_build_object('sub', member_suspended)::text,
    true
  );
  EXECUTE 'SET LOCAL ROLE authenticated';
  UPDATE public.leads
  SET organization_id = org_suspended
  WHERE id = lead_suspended;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 0 THEN
    RAISE EXCEPTION 'suspended member updated the old lead row';
  END IF;
  DELETE FROM public.leads WHERE id = lead_suspended;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 0 THEN
    RAISE EXCEPTION 'suspended member deleted a lead';
  END IF;
  IF (
    SELECT count(*) FROM public.organizations WHERE id = org_suspended
  ) <> 0 THEN
    RAISE EXCEPTION 'suspended member selected the organization';
  END IF;
  EXECUTE 'RESET ROLE';

  PERFORM set_config(
    'request.jwt.claims',
    json_build_object('sub', member_deleted)::text,
    true
  );
  EXECUTE 'SET LOCAL ROLE authenticated';
  IF (
    SELECT count(*) FROM public.organizations WHERE id = org_deleted
  ) <> 0 THEN
    RAISE EXCEPTION 'soft-deleted organization remained visible';
  END IF;
  UPDATE public.organizations
  SET deleted_at = NULL
  WHERE id = org_deleted;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 0 THEN
    RAISE EXCEPTION 'soft-deleted organization was updated';
  END IF;
  EXECUTE 'RESET ROLE';

  PERFORM set_config(
    'request.jwt.claims',
    json_build_object('sub', agent_pilot)::text,
    true
  );
  EXECUTE 'SET LOCAL ROLE authenticated';
  DELETE FROM public.leads WHERE id = lead_pilot;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 0 THEN
    RAISE EXCEPTION 'agent delete bypassed the owner/admin restriction';
  END IF;
  EXECUTE 'RESET ROLE';

  PERFORM set_config(
    'request.jwt.claims',
    json_build_object('sub', owner_active)::text,
    true
  );
  EXECUTE 'SET LOCAL ROLE authenticated';
  DELETE FROM public.leads WHERE id = lead_active;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'active owner delete was denied';
  END IF;
  EXECUTE 'RESET ROLE';

  PERFORM set_config(
    'request.jwt.claims',
    json_build_object('sub', owner_active)::text,
    true
  );
  EXECUTE 'SET LOCAL ROLE authenticated';
  IF public.organization_entitlement_allows_access(org_active) IS NOT TRUE THEN
    RAISE EXCEPTION 'member helper did not allow the active organization';
  END IF;
  IF public.organization_entitlement_allows_access(org_suspended) IS NOT FALSE THEN
    RAISE EXCEPTION 'member helper allowed a suspended organization';
  END IF;
  IF public.organization_entitlement_allows_access(
    '88888888-8888-4888-8888-888888888888'
  ) IS NOT FALSE THEN
    RAISE EXCEPTION 'helper revealed another tenant entitlement';
  END IF;
  BEGIN
    PERFORM status FROM public.organization_entitlements;
    RAISE EXCEPTION 'authenticated read entitlement rows';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
  EXECUTE 'RESET ROLE';

  EXECUTE 'SET LOCAL ROLE service_role';
  IF (
    SELECT count(*)
    FROM public.leads
    WHERE id = lead_suspended
  ) <> 1 THEN
    RAISE EXCEPTION 'service_role could not read a suspended organization lead';
  END IF;
  EXECUTE 'RESET ROLE';

  BEGIN
    EXECUTE 'SET LOCAL ROLE anon';
    PERFORM public.organization_entitlement_allows_access(org_active);
    RAISE EXCEPTION 'anon executed the entitlement helper';
  EXCEPTION
    WHEN insufficient_privilege THEN
      EXECUTE 'RESET ROLE';
  END;

  CREATE TEMP TABLE expected_policy (
    table_name TEXT NOT NULL,
    policy_name TEXT NOT NULL,
    command "char" NOT NULL,
    PRIMARY KEY (table_name, policy_name)
  ) ON COMMIT DROP;

  INSERT INTO expected_policy (table_name, policy_name, command) VALUES
    ('organizations', 'organizations: members can select', 'r'),
    ('organizations', 'organizations: owners and admins can update', 'w'),
    ('organization_members', 'organization_members: members can select own org', 'r'),
    ('organization_members', 'organization_members: owners and admins can insert', 'a'),
    ('organization_members', 'organization_members: owners and admins can update', 'w'),
    ('organization_members', 'organization_members: owners and admins can delete', 'd'),
    ('leads', 'leads: members can select', 'r'),
    ('leads', 'leads: members can insert', 'a'),
    ('leads', 'leads: members can update', 'w'),
    ('leads', 'leads: owners and admins can delete', 'd'),
    ('lead_activities', 'lead_activities: members can select', 'r'),
    ('lead_activities', 'lead_activities: members can insert', 'a'),
    ('conversations', 'conversations: members can select', 'r'),
    ('conversations', 'conversations: members can insert', 'a'),
    ('conversations', 'conversations: members can update', 'w'),
    ('messages', 'messages: members can select', 'r'),
    ('messages', 'messages: members can insert', 'a'),
    ('lead_follow_ups', 'lead_follow_ups: members can select', 'r'),
    ('lead_follow_ups', 'lead_follow_ups: members can insert', 'a'),
    ('lead_follow_ups', 'lead_follow_ups: members can update', 'w'),
    ('appointments', 'appointments: members can select', 'r'),
    ('appointments', 'appointments: members can insert', 'a'),
    ('appointments', 'appointments: members can update', 'w'),
    ('ai_execution_jobs', 'ai_execution_jobs: members can select', 'r'),
    ('ai_execution_jobs', 'ai_execution_jobs: members can insert', 'a'),
    ('ai_execution_jobs', 'ai_execution_jobs: members can update', 'w'),
    ('ai_tool_actions', 'ai_tool_actions: members can select', 'r'),
    ('ai_tool_actions', 'ai_tool_actions: members can insert', 'a'),
    ('ai_tool_actions', 'ai_tool_actions: members can update', 'w'),
    ('ai_sales_analyses', 'ai_sales_analyses: members can select', 'r'),
    ('ai_sales_analyses', 'ai_sales_analyses: members can insert', 'a'),
    ('ai_sales_analyses', 'ai_sales_analyses: members can update', 'w'),
    ('ai_sales_recommendations', 'ai_sales_recommendations: members can select', 'r'),
    ('ai_sales_recommendations', 'ai_sales_recommendations: members can insert', 'a'),
    ('ai_sales_recommendations', 'ai_sales_recommendations: members can update', 'w'),
    ('channel_accounts', 'channel_accounts: members can select', 'r'),
    ('channel_accounts', 'channel_accounts: owners and admins can insert', 'a'),
    ('channel_accounts', 'channel_accounts: owners and admins can update', 'w'),
    ('channel_identities', 'channel_identities: members can select', 'r'),
    ('channel_identities', 'channel_identities: members can update', 'w'),
    ('channel_message_refs', 'channel_message_refs: members can select', 'r'),
    ('channel_delivery_jobs', 'channel_delivery_jobs: members can select', 'r'),
    ('channel_delivery_jobs', 'channel_delivery_jobs: members can insert', 'a'),
    ('channel_delivery_jobs', 'channel_delivery_jobs: members can update', 'w'),
    ('organization_sales_profiles', 'organization_sales_profiles: members can select', 'r'),
    ('organization_sales_profiles', 'organization_sales_profiles: owners and admins can insert', 'a'),
    ('organization_sales_profiles', 'organization_sales_profiles: owners and admins can update', 'w');

  SELECT string_agg(expected.policy_name, ', ' ORDER BY expected.policy_name)
  INTO missing_policies
  FROM expected_policy AS expected
  WHERE NOT EXISTS (
    SELECT 1
    FROM pg_policy AS policy
    JOIN pg_class AS relation ON relation.oid = policy.polrelid
    JOIN pg_namespace AS namespace ON namespace.oid = relation.relnamespace
    WHERE namespace.nspname = 'public'
      AND relation.relname = expected.table_name
      AND policy.polname = expected.policy_name
      AND policy.polcmd = expected.command
      AND policy.polpermissive
      AND (
        SELECT count(*)
        FROM pg_policy AS duplicate
        WHERE duplicate.polrelid = policy.polrelid
          AND duplicate.polname = policy.polname
      ) = 1
      AND (
        (
          expected.command = 'a'
          AND policy.polqual IS NULL
          AND pg_get_expr(policy.polwithcheck, policy.polrelid)
            LIKE '%organization_entitlement_allows_access%'
          AND pg_get_expr(policy.polwithcheck, policy.polrelid)
            LIKE '%auth_user_role_in_org%'
        )
        OR (
          expected.command IN ('r', 'd')
          AND policy.polwithcheck IS NULL
          AND pg_get_expr(policy.polqual, policy.polrelid)
            LIKE '%organization_entitlement_allows_access%'
          AND pg_get_expr(policy.polqual, policy.polrelid)
            LIKE '%auth_user_role_in_org%'
        )
        OR (
          expected.command = 'w'
          AND pg_get_expr(policy.polqual, policy.polrelid)
            LIKE '%organization_entitlement_allows_access%'
          AND pg_get_expr(policy.polqual, policy.polrelid)
            LIKE '%auth_user_role_in_org%'
          AND (
            (
              relation.relname = 'organization_members'
              AND policy.polwithcheck IS NULL
            )
            OR (
              relation.relname <> 'organization_members'
              AND pg_get_expr(policy.polwithcheck, policy.polrelid)
                LIKE '%organization_entitlement_allows_access%'
              AND pg_get_expr(policy.polwithcheck, policy.polrelid)
                LIKE '%auth_user_role_in_org%'
            )
          )
        )
      )
  );

  IF missing_policies IS NOT NULL THEN
    RAISE EXCEPTION 'policies were not replaced with membership and entitlement checks: %', missing_policies;
  END IF;

  SELECT string_agg(relation.relname || '.' || policy.polname, ', ' ORDER BY relation.relname, policy.polname)
  INTO unexpected_policies
  FROM pg_policy AS policy
  JOIN pg_class AS relation ON relation.oid = policy.polrelid
  JOIN pg_namespace AS namespace ON namespace.oid = relation.relnamespace
  WHERE namespace.nspname = 'public'
    AND relation.relname IN (SELECT DISTINCT table_name FROM expected_policy)
    AND NOT EXISTS (
      SELECT 1
      FROM expected_policy AS expected
      WHERE expected.table_name = relation.relname
        AND expected.policy_name = policy.polname
    );

  IF unexpected_policies IS NOT NULL THEN
    RAISE EXCEPTION 'unexpected permissive policies remain: %', unexpected_policies;
  END IF;

  IF (
    SELECT count(*)
    FROM pg_policy AS policy
    JOIN pg_class AS relation ON relation.oid = policy.polrelid
    JOIN pg_namespace AS namespace ON namespace.oid = relation.relnamespace
    WHERE namespace.nspname = 'public'
      AND relation.relname IN (SELECT DISTINCT table_name FROM expected_policy)
  ) <> (SELECT count(*) FROM expected_policy) THEN
    RAISE EXCEPTION 'tenant policy count does not match the replaced set';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_policy AS policy
    JOIN pg_class AS relation ON relation.oid = policy.polrelid
    WHERE relation.relname = 'organization_members'
      AND policy.polname = 'organization_members: owners and admins can update'
      AND policy.polwithcheck IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'organization member update gained a separate check expression';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_policy AS policy
    JOIN pg_class AS relation ON relation.oid = policy.polrelid
    JOIN expected_policy AS expected
      ON expected.table_name = relation.relname
     AND expected.policy_name = policy.polname
    WHERE expected.command = 'w'
      AND relation.relname <> 'organization_members'
      AND policy.polwithcheck IS NULL
  ) THEN
    RAISE EXCEPTION 'an update policy does not check the new row';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_policy AS policy
    JOIN pg_class AS relation ON relation.oid = policy.polrelid
    WHERE relation.relname = 'organizations'
      AND policy.polname = 'organizations: members can select'
      AND pg_get_expr(policy.polqual, policy.polrelid) LIKE '%deleted_at IS NULL%'
  ) THEN
    RAISE EXCEPTION 'organization select no longer enforces soft delete';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_policy
    WHERE polname IN (
      'channel_accounts: members can insert',
      'channel_accounts: members can update'
    )
  ) THEN
    RAISE EXCEPTION 'older member channel-account write policies remain';
  END IF;

  IF (
    SELECT count(*)
    FROM pg_policy AS policy
    JOIN pg_class AS relation ON relation.oid = policy.polrelid
    WHERE relation.relname = 'profiles'
  ) <> 2
  OR EXISTS (
    SELECT 1
    FROM pg_policy AS policy
    JOIN pg_class AS relation ON relation.oid = policy.polrelid
    WHERE relation.relname = 'profiles'
      AND (
        COALESCE(pg_get_expr(policy.polqual, policy.polrelid), '')
          LIKE '%organization_entitlement_allows_access%'
        OR COALESCE(pg_get_expr(policy.polwithcheck, policy.polrelid), '')
          LIKE '%organization_entitlement_allows_access%'
      )
  ) THEN
    RAISE EXCEPTION 'profile policies were changed';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_policy AS policy
    JOIN pg_class AS relation ON relation.oid = policy.polrelid
    WHERE relation.relname = 'channel_account_secrets'
  ) THEN
    RAISE EXCEPTION 'channel secret policies were introduced';
  END IF;
END;
$$;
