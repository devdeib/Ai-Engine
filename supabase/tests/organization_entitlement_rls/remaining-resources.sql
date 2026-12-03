-- Database-level checks for follow-ups, appointments, sales profiles,
-- channel accounts, and organization members.
-- Runs after 20261203131726_organization_entitlement_rls.sql on the
-- disposable fixture. The session role is authenticated and auth.uid()
-- comes from request.jwt.claims.sub.

CREATE OR REPLACE FUNCTION pg_temp.become(p_user UUID)
RETURNS VOID
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object('sub', p_user)::text,
    true
  );
  EXECUTE 'SET LOCAL ROLE authenticated';
END;
$$;

DO $$
DECLARE
  owner_a UUID := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
  outsider UUID := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
  member_suspended UUID := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
  member_deleted UUID := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa7';
  owner_trial UUID := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa8';
  agent_b UUID := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa9';
  agent_a UUID := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa10';
  owner_b UUID := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11';
  invitee UUID := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa12';
  admin_a UUID := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa13';
  org_a UUID := '11111111-1111-4111-8111-111111111111';
  org_b UUID := '22222222-2222-4222-8222-222222222222';
  org_suspended UUID := '33333333-3333-4333-8333-333333333333';
  org_deleted UUID := '77777777-7777-4777-8777-777777777777';
  org_trial UUID := '88888888-8888-4888-8888-888888888888';
  follow_a UUID := 'f0f0f0f0-f0f0-40f0-80f0-f0f0f0f0f0a1';
  follow_b UUID := 'f0f0f0f0-f0f0-40f0-80f0-f0f0f0f0f0b2';
  follow_suspended UUID := 'f0f0f0f0-f0f0-40f0-80f0-f0f0f0f0f0c3';
  follow_deleted UUID := 'f0f0f0f0-f0f0-40f0-80f0-f0f0f0f0f0d4';
  follow_new UUID := 'f0f0f0f0-f0f0-40f0-80f0-f0f0f0f0f0e5';
  appt_a UUID := 'a0a0a0a0-a0a0-40a0-80a0-a0a0a0a0a0a1';
  appt_b UUID := 'a0a0a0a0-a0a0-40a0-80a0-a0a0a0a0a0b2';
  appt_suspended UUID := 'a0a0a0a0-a0a0-40a0-80a0-a0a0a0a0a0c3';
  appt_new UUID := 'a0a0a0a0-a0a0-40a0-80a0-a0a0a0a0a0e5';
  channel_a UUID := 'c0c0c0c0-c0c0-40c0-80c0-c0c0c0c0c0a1';
  channel_b UUID := 'c0c0c0c0-c0c0-40c0-80c0-c0c0c0c0c0b2';
  channel_suspended UUID := 'c0c0c0c0-c0c0-40c0-80c0-c0c0c0c0c0c3';
  channel_new_a UUID := 'c0c0c0c0-c0c0-40c0-80c0-c0c0c0c0c0e5';
  channel_new_b UUID := 'c0c0c0c0-c0c0-40c0-80c0-c0c0c0c0c0e6';
  v_count INTEGER;
  v_rows INTEGER;
  v_marker TEXT;
  v_org UUID;
  v_role public.member_role;
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_policy AS policy
    JOIN pg_class AS relation ON relation.oid = policy.polrelid
    JOIN pg_namespace AS namespace ON namespace.oid = relation.relnamespace
    WHERE namespace.nspname = 'public'
      AND relation.relname IN (
        'lead_follow_ups',
        'appointments',
        'channel_accounts',
        'organization_sales_profiles'
      )
      AND policy.polcmd = 'd'
  ) THEN
    RAISE EXCEPTION 'a delete policy exists where the migration defines none';
  END IF;

  -- Organization A and Organization B read their own rows and not each other's.
  PERFORM pg_temp.become(owner_a);
  SELECT count(*) INTO v_count FROM public.lead_follow_ups WHERE id = follow_a;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'organization A could not read its follow-up';
  END IF;
  SELECT count(*) INTO v_count FROM public.lead_follow_ups WHERE id = follow_b;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'organization A read organization B follow-up';
  END IF;
  SELECT count(*) INTO v_count FROM public.appointments WHERE id = appt_a;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'organization A could not read its appointment';
  END IF;
  SELECT count(*) INTO v_count FROM public.appointments WHERE id = appt_b;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'organization A read organization B appointment';
  END IF;
  SELECT count(*) INTO v_count
  FROM public.organization_sales_profiles
  WHERE organization_id = org_a;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'organization A could not read its sales profile';
  END IF;
  SELECT count(*) INTO v_count
  FROM public.organization_sales_profiles
  WHERE organization_id = org_b;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'organization A read organization B sales profile';
  END IF;
  SELECT count(*) INTO v_count FROM public.channel_accounts WHERE id = channel_a;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'organization A could not read its channel account';
  END IF;
  SELECT count(*) INTO v_count FROM public.channel_accounts WHERE id = channel_b;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'organization A read organization B channel account';
  END IF;
  SELECT count(*) INTO v_count
  FROM public.organization_members
  WHERE organization_id = org_a;
  IF v_count <> 3 THEN
    RAISE EXCEPTION 'organization A could not read its members';
  END IF;
  SELECT count(*) INTO v_count
  FROM public.organization_members
  WHERE organization_id = org_b;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'organization A read organization B members';
  END IF;
  IF public.organization_entitlement_allows_access(org_a) IS NOT TRUE THEN
    RAISE EXCEPTION 'helper denied organization A to its owner';
  END IF;
  IF public.organization_entitlement_allows_access(org_b) IS NOT FALSE THEN
    RAISE EXCEPTION 'helper allowed organization A to read organization B entitlement';
  END IF;
  EXECUTE 'RESET ROLE';

  PERFORM pg_temp.become(owner_b);
  SELECT count(*) INTO v_count FROM public.lead_follow_ups WHERE id = follow_b;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'organization B could not read its follow-up';
  END IF;
  SELECT count(*) INTO v_count FROM public.lead_follow_ups WHERE id = follow_a;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'organization B read organization A follow-up';
  END IF;
  SELECT count(*) INTO v_count FROM public.appointments WHERE id = appt_b;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'organization B could not read its appointment';
  END IF;
  SELECT count(*) INTO v_count FROM public.appointments WHERE id = appt_a;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'organization B read organization A appointment';
  END IF;
  SELECT count(*) INTO v_count
  FROM public.organization_sales_profiles
  WHERE organization_id = org_b;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'organization B could not read its sales profile';
  END IF;
  SELECT count(*) INTO v_count
  FROM public.organization_sales_profiles
  WHERE organization_id = org_a;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'organization B read organization A sales profile';
  END IF;
  SELECT count(*) INTO v_count FROM public.channel_accounts WHERE id = channel_b;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'organization B could not read its channel account';
  END IF;
  SELECT count(*) INTO v_count FROM public.channel_accounts WHERE id = channel_a;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'organization B read organization A channel account';
  END IF;
  SELECT count(*) INTO v_count
  FROM public.organization_members
  WHERE organization_id = org_b;
  IF v_count <> 2 THEN
    RAISE EXCEPTION 'organization B could not read its members';
  END IF;
  SELECT count(*) INTO v_count
  FROM public.organization_members
  WHERE organization_id = org_a;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'organization B read organization A members';
  END IF;
  IF public.organization_entitlement_allows_access(org_b) IS NOT TRUE THEN
    RAISE EXCEPTION 'helper denied organization B to its owner';
  END IF;
  IF public.organization_entitlement_allows_access(org_a) IS NOT FALSE THEN
    RAISE EXCEPTION 'helper allowed organization B to read organization A entitlement';
  END IF;
  EXECUTE 'RESET ROLE';

  -- Agent reads are allowed. Agent writes are member-level for follow-ups
  -- and appointments, and owner/admin for the other three resources.
  PERFORM pg_temp.become(agent_a);
  SELECT count(*) INTO v_count FROM public.lead_follow_ups WHERE id = follow_a;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'agent could not read its organization follow-up';
  END IF;
  UPDATE public.lead_follow_ups
  SET marker = 'follow-a-agent'
  WHERE id = follow_a;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'agent follow-up update in its organization was denied';
  END IF;
  BEGIN
    INSERT INTO public.lead_follow_ups (id, organization_id, marker)
    VALUES (follow_new, org_b, 'stolen-follow-up');
    RAISE EXCEPTION 'agent inserted a follow-up into another organization';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
  BEGIN
    INSERT INTO public.channel_accounts (id, organization_id, marker)
    VALUES ('c0c0c0c0-c0c0-40c0-80c0-c0c0c0c0c0d4', org_a, 'agent-channel');
    RAISE EXCEPTION 'agent channel-account insert was allowed';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
  UPDATE public.channel_accounts
  SET marker = 'agent-channel-update'
  WHERE id = channel_a;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 0 THEN
    RAISE EXCEPTION 'agent updated a channel account';
  END IF;
  UPDATE public.organization_sales_profiles
  SET marker = 'agent-profile'
  WHERE organization_id = org_a;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 0 THEN
    RAISE EXCEPTION 'agent updated a sales profile';
  END IF;
  BEGIN
    INSERT INTO public.organization_members (organization_id, user_id, role)
    VALUES (org_a, invitee, 'agent');
    RAISE EXCEPTION 'agent inserted an organization member';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
  UPDATE public.organization_members
  SET role = 'admin'
  WHERE organization_id = org_a
    AND user_id = owner_a;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 0 THEN
    RAISE EXCEPTION 'agent updated an organization member';
  END IF;
  DELETE FROM public.organization_members
  WHERE organization_id = org_a
    AND user_id = admin_a;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 0 THEN
    RAISE EXCEPTION 'agent deleted an organization member';
  END IF;
  EXECUTE 'RESET ROLE';

  PERFORM pg_temp.become(agent_b);
  SELECT count(*) INTO v_count FROM public.lead_follow_ups WHERE id = follow_b;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'organization B agent could not read its follow-up';
  END IF;
  SELECT count(*) INTO v_count FROM public.lead_follow_ups WHERE id = follow_a;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'organization B agent read organization A follow-up';
  END IF;
  EXECUTE 'RESET ROLE';

  -- Non-member, suspended, and soft-deleted sessions see none of the rows.
  PERFORM pg_temp.become(outsider);
  SELECT count(*) INTO v_count FROM public.lead_follow_ups;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'non-member read follow-ups';
  END IF;
  SELECT count(*) INTO v_count FROM public.appointments;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'non-member read appointments';
  END IF;
  SELECT count(*) INTO v_count FROM public.organization_sales_profiles;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'non-member read sales profiles';
  END IF;
  SELECT count(*) INTO v_count FROM public.channel_accounts;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'non-member read channel accounts';
  END IF;
  SELECT count(*) INTO v_count FROM public.organization_members;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'non-member read organization members';
  END IF;
  BEGIN
    INSERT INTO public.lead_follow_ups (id, organization_id, marker)
    VALUES ('f0f0f0f0-f0f0-40f0-80f0-f0f0f0f0f0f6', org_a, 'outsider');
    RAISE EXCEPTION 'non-member inserted a follow-up';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
  EXECUTE 'RESET ROLE';

  PERFORM pg_temp.become(member_suspended);
  SELECT count(*) INTO v_count FROM public.lead_follow_ups WHERE id = follow_suspended;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'suspended organization read a follow-up';
  END IF;
  SELECT count(*) INTO v_count FROM public.appointments WHERE id = appt_suspended;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'suspended organization read an appointment';
  END IF;
  SELECT count(*) INTO v_count
  FROM public.organization_sales_profiles
  WHERE organization_id = org_suspended;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'suspended organization read its sales profile';
  END IF;
  SELECT count(*) INTO v_count FROM public.channel_accounts WHERE id = channel_suspended;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'suspended organization read a channel account';
  END IF;
  SELECT count(*) INTO v_count
  FROM public.organization_members
  WHERE organization_id = org_suspended;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'suspended organization read its members';
  END IF;
  UPDATE public.lead_follow_ups
  SET marker = 'suspended-write'
  WHERE id = follow_suspended;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 0 THEN
    RAISE EXCEPTION 'suspended organization updated a follow-up';
  END IF;
  BEGIN
    INSERT INTO public.appointments (id, organization_id, marker)
    VALUES ('a0a0a0a0-a0a0-40a0-80a0-a0a0a0a0a0d4', org_suspended, 'suspended');
    RAISE EXCEPTION 'suspended organization inserted an appointment';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
  IF public.organization_entitlement_allows_access(org_suspended) IS NOT FALSE THEN
    RAISE EXCEPTION 'helper allowed a suspended organization';
  END IF;
  EXECUTE 'RESET ROLE';

  PERFORM pg_temp.become(member_deleted);
  SELECT count(*) INTO v_count FROM public.lead_follow_ups WHERE id = follow_deleted;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'soft-deleted organization read a follow-up';
  END IF;
  SELECT count(*) INTO v_count
  FROM public.organization_members
  WHERE organization_id = org_deleted;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'soft-deleted organization read its members';
  END IF;
  IF public.organization_entitlement_allows_access(org_deleted) IS NOT FALSE THEN
    RAISE EXCEPTION 'helper allowed a soft-deleted organization';
  END IF;
  EXECUTE 'RESET ROLE';

  -- Own-organization writes succeed. Cross-tenant writes do not change rows.
  PERFORM pg_temp.become(owner_a);
  BEGIN
    INSERT INTO public.lead_follow_ups (id, organization_id, marker)
    VALUES (follow_new, org_a, 'follow-a-new');
  EXCEPTION
    WHEN insufficient_privilege THEN
      RAISE EXCEPTION 'organization A follow-up insert was denied';
  END;
  BEGIN
    INSERT INTO public.appointments (id, organization_id, marker)
    VALUES (appt_new, org_a, 'appt-a-new');
  EXCEPTION
    WHEN insufficient_privilege THEN
      RAISE EXCEPTION 'organization A appointment insert was denied';
  END;
  UPDATE public.appointments
  SET marker = 'appt-a-owner'
  WHERE id = appt_a;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'organization A appointment update was denied';
  END IF;
  UPDATE public.lead_follow_ups
  SET marker = 'stolen'
  WHERE id = follow_b;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 0 THEN
    RAISE EXCEPTION 'organization A updated organization B follow-up';
  END IF;
  UPDATE public.appointments
  SET marker = 'stolen'
  WHERE id = appt_b;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 0 THEN
    RAISE EXCEPTION 'organization A updated organization B appointment';
  END IF;
  BEGIN
    UPDATE public.lead_follow_ups
    SET organization_id = org_b
    WHERE id = follow_a;
    RAISE EXCEPTION 'follow-up move across organizations was allowed';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
  BEGIN
    UPDATE public.appointments
    SET organization_id = org_b
    WHERE id = appt_a;
    RAISE EXCEPTION 'appointment move across organizations was allowed';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
  BEGIN
    INSERT INTO public.lead_follow_ups (id, organization_id, marker)
    VALUES ('f0f0f0f0-f0f0-40f0-80f0-f0f0f0f0f0f7', org_b, 'stolen');
    RAISE EXCEPTION 'cross-tenant follow-up insert was allowed';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
  DELETE FROM public.lead_follow_ups WHERE id = follow_a;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 0 THEN
    RAISE EXCEPTION 'follow-up delete was allowed without a delete policy';
  END IF;
  DELETE FROM public.lead_follow_ups WHERE id = follow_b;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 0 THEN
    RAISE EXCEPTION 'cross-tenant follow-up delete affected a row';
  END IF;
  DELETE FROM public.appointments WHERE id = appt_a;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 0 THEN
    RAISE EXCEPTION 'appointment delete was allowed without a delete policy';
  END IF;

  UPDATE public.channel_accounts
  SET marker = 'channel-a-owner'
  WHERE id = channel_a;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'owner channel-account update was denied';
  END IF;
  UPDATE public.channel_accounts
  SET marker = 'stolen'
  WHERE id = channel_b;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 0 THEN
    RAISE EXCEPTION 'cross-tenant channel-account update affected a row';
  END IF;
  BEGIN
    INSERT INTO public.channel_accounts (id, organization_id, marker)
    VALUES (channel_new_a, org_a, 'channel-a-new');
  EXCEPTION
    WHEN insufficient_privilege THEN
      RAISE EXCEPTION 'owner channel-account insert was denied';
  END;
  BEGIN
    INSERT INTO public.channel_accounts (id, organization_id, marker)
    VALUES ('c0c0c0c0-c0c0-40c0-80c0-c0c0c0c0c0f7', org_b, 'stolen');
    RAISE EXCEPTION 'cross-tenant channel-account insert was allowed';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
  BEGIN
    UPDATE public.channel_accounts
    SET organization_id = org_b
    WHERE id = channel_a;
    RAISE EXCEPTION 'channel-account move across organizations was allowed';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
  DELETE FROM public.channel_accounts WHERE id = channel_a;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 0 THEN
    RAISE EXCEPTION 'channel-account delete was allowed without a delete policy';
  END IF;

  UPDATE public.organization_sales_profiles
  SET marker = 'profile-a-owner'
  WHERE organization_id = org_a;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'owner sales-profile update was denied';
  END IF;
  UPDATE public.organization_sales_profiles
  SET marker = 'stolen'
  WHERE organization_id = org_b;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 0 THEN
    RAISE EXCEPTION 'cross-tenant sales-profile update affected a row';
  END IF;
  BEGIN
    INSERT INTO public.organization_sales_profiles (organization_id, marker)
    VALUES (org_b, 'stolen');
    RAISE EXCEPTION 'cross-tenant sales-profile insert was allowed';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
  BEGIN
    UPDATE public.organization_sales_profiles
    SET organization_id = org_b
    WHERE organization_id = org_a;
    RAISE EXCEPTION 'sales-profile move across organizations was allowed';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
  DELETE FROM public.organization_sales_profiles WHERE organization_id = org_a;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 0 THEN
    RAISE EXCEPTION 'sales-profile delete was allowed without a delete policy';
  END IF;

  BEGIN
    INSERT INTO public.organization_members (organization_id, user_id, role)
    VALUES (org_a, invitee, 'agent');
  EXCEPTION
    WHEN insufficient_privilege THEN
      RAISE EXCEPTION 'owner member insert was denied';
  END;
  BEGIN
    INSERT INTO public.organization_members (organization_id, user_id, role)
    VALUES (org_b, invitee, 'agent');
    RAISE EXCEPTION 'cross-tenant member insert was allowed';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
  UPDATE public.organization_members
  SET role = 'agent'
  WHERE organization_id = org_b
    AND user_id = owner_b;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 0 THEN
    RAISE EXCEPTION 'cross-tenant member update affected a row';
  END IF;
  BEGIN
    UPDATE public.organization_members
    SET organization_id = org_b
    WHERE organization_id = org_a
      AND user_id = invitee;
    RAISE EXCEPTION 'member move across organizations was allowed';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
  DELETE FROM public.organization_members
  WHERE organization_id = org_b
    AND user_id = agent_b;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 0 THEN
    RAISE EXCEPTION 'cross-tenant member delete affected a row';
  END IF;
  DELETE FROM public.organization_members
  WHERE organization_id = org_a
    AND user_id = invitee;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'owner member delete was denied';
  END IF;
  EXECUTE 'RESET ROLE';

  PERFORM pg_temp.become(admin_a);
  UPDATE public.channel_accounts
  SET marker = 'channel-a-admin'
  WHERE id = channel_a;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'admin channel-account update was denied';
  END IF;
  UPDATE public.organization_sales_profiles
  SET marker = 'profile-a-admin'
  WHERE organization_id = org_a;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'admin sales-profile update was denied';
  END IF;
  EXECUTE 'RESET ROLE';

  PERFORM pg_temp.become(owner_b);
  BEGIN
    INSERT INTO public.channel_accounts (id, organization_id, marker)
    VALUES (channel_new_b, org_b, 'channel-b-new');
  EXCEPTION
    WHEN insufficient_privilege THEN
      RAISE EXCEPTION 'organization B channel-account insert was denied';
  END;
  UPDATE public.organization_sales_profiles
  SET marker = 'profile-b-owner'
  WHERE organization_id = org_b;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'organization B sales-profile update was denied';
  END IF;
  UPDATE public.channel_accounts
  SET marker = 'stolen'
  WHERE id = channel_a;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 0 THEN
    RAISE EXCEPTION 'organization B updated organization A channel account';
  END IF;
  EXECUTE 'RESET ROLE';

  PERFORM pg_temp.become(owner_trial);
  BEGIN
    INSERT INTO public.organization_sales_profiles (organization_id, marker)
    VALUES (org_trial, 'profile-trial');
  EXCEPTION
    WHEN insufficient_privilege THEN
      RAISE EXCEPTION 'trial owner sales-profile insert was denied';
  END;
  EXECUTE 'RESET ROLE';

  -- Table owner bypasses RLS, so rejected writes are checked after RESET ROLE.
  SELECT marker INTO v_marker FROM public.lead_follow_ups WHERE id = follow_a;
  IF v_marker IS DISTINCT FROM 'follow-a-agent' THEN
    RAISE EXCEPTION 'own follow-up update did not persist';
  END IF;
  SELECT organization_id INTO v_org FROM public.lead_follow_ups WHERE id = follow_a;
  IF v_org IS DISTINCT FROM org_a THEN
    RAISE EXCEPTION 'rejected follow-up move changed organization_id';
  END IF;
  SELECT marker INTO v_marker FROM public.lead_follow_ups WHERE id = follow_b;
  IF v_marker IS DISTINCT FROM 'follow-b' THEN
    RAISE EXCEPTION 'rejected follow-up update changed organization B';
  END IF;
  IF (
    SELECT count(*) FROM public.lead_follow_ups WHERE id = follow_a
  ) <> 1 THEN
    RAISE EXCEPTION 'follow-up delete removed a row';
  END IF;
  SELECT marker, organization_id INTO v_marker, v_org
  FROM public.appointments WHERE id = appt_a;
  IF v_marker IS DISTINCT FROM 'appt-a-owner' OR v_org IS DISTINCT FROM org_a THEN
    RAISE EXCEPTION 'appointment row was moved or lost its owner update';
  END IF;
  SELECT marker INTO v_marker FROM public.appointments WHERE id = appt_b;
  IF v_marker IS DISTINCT FROM 'appt-b' THEN
    RAISE EXCEPTION 'rejected appointment update changed organization B';
  END IF;
  SELECT marker, organization_id INTO v_marker, v_org
  FROM public.channel_accounts WHERE id = channel_a;
  IF v_marker IS DISTINCT FROM 'channel-a-admin' OR v_org IS DISTINCT FROM org_a THEN
    RAISE EXCEPTION 'channel account was moved or lost its admin update';
  END IF;
  SELECT marker INTO v_marker FROM public.channel_accounts WHERE id = channel_b;
  IF v_marker IS DISTINCT FROM 'channel-b' THEN
    RAISE EXCEPTION 'rejected channel update changed organization B';
  END IF;
  IF (
    SELECT count(*) FROM public.channel_accounts WHERE id IN (channel_new_a, channel_new_b)
  ) <> 2 THEN
    RAISE EXCEPTION 'own-organization channel inserts did not persist';
  END IF;
  SELECT marker INTO v_marker
  FROM public.organization_sales_profiles
  WHERE organization_id = org_a;
  IF v_marker IS DISTINCT FROM 'profile-a-admin' THEN
    RAISE EXCEPTION 'sales profile lost its admin update';
  END IF;
  SELECT marker INTO v_marker
  FROM public.organization_sales_profiles
  WHERE organization_id = org_b;
  IF v_marker IS DISTINCT FROM 'profile-b-owner' THEN
    RAISE EXCEPTION 'organization B sales profile was changed by organization A';
  END IF;
  IF (
    SELECT count(*)
    FROM public.organization_sales_profiles
    WHERE organization_id = org_trial
      AND marker = 'profile-trial'
  ) <> 1 THEN
    RAISE EXCEPTION 'trial sales-profile insert did not persist';
  END IF;
  SELECT role INTO v_role
  FROM public.organization_members
  WHERE organization_id = org_a
    AND user_id = owner_a;
  IF v_role IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'agent changed the owner role';
  END IF;
  IF (
    SELECT count(*)
    FROM public.organization_members
    WHERE user_id = invitee
  ) <> 0 THEN
    RAISE EXCEPTION 'invitee membership remained after owner delete or was copied';
  END IF;
  IF (
    SELECT count(*)
    FROM public.organization_members
    WHERE organization_id = org_b
      AND user_id = agent_b
      AND role = 'agent'
  ) <> 1 THEN
    RAISE EXCEPTION 'cross-tenant member delete changed organization B';
  END IF;
  SELECT marker INTO v_marker
  FROM public.lead_follow_ups
  WHERE id = follow_suspended;
  IF v_marker IS DISTINCT FROM 'follow-suspended' THEN
    RAISE EXCEPTION 'suspended session changed a follow-up';
  END IF;

  EXECUTE 'SET LOCAL ROLE service_role';
  IF (
    SELECT count(*)
    FROM public.lead_follow_ups
    WHERE id IN (follow_a, follow_b, follow_suspended, follow_deleted)
  ) <> 4 THEN
    RAISE EXCEPTION 'service_role did not bypass follow-up RLS';
  END IF;
  EXECUTE 'RESET ROLE';
END;
$$;
