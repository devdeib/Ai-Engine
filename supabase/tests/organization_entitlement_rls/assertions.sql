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
  missing_policies TEXT;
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

  SELECT string_agg(expected.policy_name, ', ' ORDER BY expected.policy_name)
  INTO missing_policies
  FROM (
    VALUES
      ('organizations', 'organizations: members can select'),
      ('organizations', 'organizations: owners and admins can update'),
      ('organization_members', 'organization_members: members can select own org'),
      ('organization_members', 'organization_members: owners and admins can insert'),
      ('organization_members', 'organization_members: owners and admins can update'),
      ('organization_members', 'organization_members: owners and admins can delete'),
      ('leads', 'leads: members can select'),
      ('leads', 'leads: members can insert'),
      ('leads', 'leads: members can update'),
      ('leads', 'leads: owners and admins can delete'),
      ('lead_activities', 'lead_activities: members can select'),
      ('lead_activities', 'lead_activities: members can insert'),
      ('conversations', 'conversations: members can select'),
      ('conversations', 'conversations: members can insert'),
      ('conversations', 'conversations: members can update'),
      ('messages', 'messages: members can select'),
      ('messages', 'messages: members can insert'),
      ('lead_follow_ups', 'lead_follow_ups: members can select'),
      ('lead_follow_ups', 'lead_follow_ups: members can insert'),
      ('lead_follow_ups', 'lead_follow_ups: members can update'),
      ('appointments', 'appointments: members can select'),
      ('appointments', 'appointments: members can insert'),
      ('appointments', 'appointments: members can update'),
      ('ai_execution_jobs', 'ai_execution_jobs: members can select'),
      ('ai_execution_jobs', 'ai_execution_jobs: members can insert'),
      ('ai_execution_jobs', 'ai_execution_jobs: members can update'),
      ('ai_tool_actions', 'ai_tool_actions: members can select'),
      ('ai_tool_actions', 'ai_tool_actions: members can insert'),
      ('ai_tool_actions', 'ai_tool_actions: members can update'),
      ('ai_sales_analyses', 'ai_sales_analyses: members can select'),
      ('ai_sales_analyses', 'ai_sales_analyses: members can insert'),
      ('ai_sales_analyses', 'ai_sales_analyses: members can update'),
      ('ai_sales_recommendations', 'ai_sales_recommendations: members can select'),
      ('ai_sales_recommendations', 'ai_sales_recommendations: members can insert'),
      ('ai_sales_recommendations', 'ai_sales_recommendations: members can update'),
      ('channel_accounts', 'channel_accounts: members can select'),
      ('channel_accounts', 'channel_accounts: owners and admins can insert'),
      ('channel_accounts', 'channel_accounts: owners and admins can update'),
      ('channel_identities', 'channel_identities: members can select'),
      ('channel_identities', 'channel_identities: members can update'),
      ('channel_message_refs', 'channel_message_refs: members can select'),
      ('channel_delivery_jobs', 'channel_delivery_jobs: members can select'),
      ('channel_delivery_jobs', 'channel_delivery_jobs: members can insert'),
      ('channel_delivery_jobs', 'channel_delivery_jobs: members can update'),
      ('organization_sales_profiles', 'organization_sales_profiles: members can select'),
      ('organization_sales_profiles', 'organization_sales_profiles: owners and admins can insert'),
      ('organization_sales_profiles', 'organization_sales_profiles: owners and admins can update')
  ) AS expected(table_name, policy_name)
  WHERE NOT EXISTS (
    SELECT 1
    FROM pg_policy AS policy
    JOIN pg_class AS relation ON relation.oid = policy.polrelid
    JOIN pg_namespace AS namespace ON namespace.oid = relation.relnamespace
    WHERE namespace.nspname = 'public'
      AND relation.relname = expected.table_name
      AND policy.polname = expected.policy_name
      AND (
        pg_get_expr(policy.polqual, policy.polrelid)
          LIKE '%organization_entitlement_allows_access%'
        OR pg_get_expr(policy.polwithcheck, policy.polrelid)
          LIKE '%organization_entitlement_allows_access%'
      )
      AND (
        pg_get_expr(policy.polqual, policy.polrelid) LIKE '%auth_user_role_in_org%'
        OR pg_get_expr(policy.polwithcheck, policy.polrelid) LIKE '%auth_user_role_in_org%'
      )
  );

  IF missing_policies IS NOT NULL THEN
    RAISE EXCEPTION 'policies missing entitlement enforcement: %', missing_policies;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_policy AS policy
    JOIN pg_class AS relation ON relation.oid = policy.polrelid
    WHERE relation.relname = 'profiles'
      AND pg_get_expr(policy.polqual, policy.polrelid)
        LIKE '%organization_entitlement_allows_access%'
  ) THEN
    RAISE EXCEPTION 'profile policy was changed';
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
