-- One organization, one owner, and one lead.
-- Active read, suspend, denied read/update/delete, unchanged lead, reactivate,
-- active entitlement, and the same read again.
-- Uses mutate_organization_entitlement and the RLS policies from
-- 20261203131726_organization_entitlement_rls.sql.
-- One transaction, then ROLLBACK. Does not persist rows.

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE FUNCTION pg_temp.visible_lead_count(p_user UUID, p_lead UUID)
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

CREATE FUNCTION pg_temp.visible_lead_values(p_user UUID, p_lead UUID)
RETURNS TEXT
LANGUAGE plpgsql
AS $$
DECLARE
  v_values TEXT;
BEGIN
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object('sub', p_user)::text,
    true
  );
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT first_name || '|' || last_name || '|' || email
  INTO v_values
  FROM public.leads
  WHERE id = p_lead;
  EXECUTE 'RESET ROLE';
  RETURN v_values;
END;
$$;

CREATE FUNCTION pg_temp.member_update_lead(p_user UUID, p_lead UUID)
RETURNS INTEGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_rows INTEGER;
BEGIN
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object('sub', p_user)::text,
    true
  );
  EXECUTE 'SET LOCAL ROLE authenticated';
  UPDATE public.leads
  SET first_name = 'Changed'
  WHERE id = p_lead;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  EXECUTE 'RESET ROLE';
  RETURN v_rows;
END;
$$;

CREATE FUNCTION pg_temp.member_delete_lead(p_user UUID, p_lead UUID)
RETURNS INTEGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_rows INTEGER;
BEGIN
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object('sub', p_user)::text,
    true
  );
  EXECUTE 'SET LOCAL ROLE authenticated';
  DELETE FROM public.leads WHERE id = p_lead;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  EXECUTE 'RESET ROLE';
  RETURN v_rows;
END;
$$;

DO $$
DECLARE
  org_id UUID := '12121212-1212-4121-8121-121212121212';
  user_id UUID := '13131313-1313-4131-8131-131313131313';
  lead_id UUID := '14141414-1414-4141-8141-141414141414';
  lead_values CONSTANT TEXT := 'Nora|Haddad|nora.haddad@example.com';
  v_result JSONB;
  v_status TEXT;
  v_source TEXT;
  v_stored TEXT;
BEGIN
  INSERT INTO auth.users (id) VALUES (user_id);
  INSERT INTO public.organizations (id, name, slug)
  VALUES (org_id, 'Lifecycle Realty', 'lifecycle-realty');
  INSERT INTO public.organization_members (organization_id, user_id, role)
  VALUES (org_id, user_id, 'owner');
  INSERT INTO public.organization_entitlements (organization_id, status, access_source)
  VALUES (org_id, 'active', 'manual_grant');
  INSERT INTO public.leads (id, organization_id, first_name, last_name, email)
  VALUES (lead_id, org_id, 'Nora', 'Haddad', 'nora.haddad@example.com');

  IF pg_temp.visible_lead_count(user_id, lead_id) <> 1 THEN
    RAISE EXCEPTION 'active member could not read the lead';
  END IF;
  IF pg_temp.visible_lead_values(user_id, lead_id) IS DISTINCT FROM lead_values THEN
    RAISE EXCEPTION 'active member read unexpected lead values';
  END IF;

  v_result := public.mutate_organization_entitlement(
    org_id,
    'suspend',
    'platform_admin',
    NULL,
    'lifecycle hold'
  );
  IF COALESCE((v_result->>'ok')::boolean, false) IS NOT TRUE
     OR v_result->>'status' IS DISTINCT FROM 'suspended'
     OR v_result->>'access_source' IS DISTINCT FROM 'manual_grant' THEN
    RAISE EXCEPTION 'suspend did not return suspended/manual_grant: %', v_result;
  END IF;

  SELECT status, access_source
  INTO v_status, v_source
  FROM public.organization_entitlements
  WHERE organization_id = org_id;
  IF v_status IS DISTINCT FROM 'suspended'
     OR v_source IS DISTINCT FROM 'manual_grant' THEN
    RAISE EXCEPTION 'entitlement row was not suspended/manual_grant';
  END IF;

  IF pg_temp.visible_lead_count(user_id, lead_id) <> 0
     OR pg_temp.visible_lead_values(user_id, lead_id) IS NOT NULL THEN
    RAISE EXCEPTION 'suspended member could still read the lead';
  END IF;
  IF pg_temp.member_update_lead(user_id, lead_id) <> 0 THEN
    RAISE EXCEPTION 'suspended member updated the lead';
  END IF;
  IF pg_temp.member_delete_lead(user_id, lead_id) <> 0 THEN
    RAISE EXCEPTION 'suspended member deleted the lead';
  END IF;

  SELECT first_name || '|' || last_name || '|' || email
  INTO v_stored
  FROM public.leads
  WHERE id = lead_id;
  IF v_stored IS DISTINCT FROM lead_values THEN
    RAISE EXCEPTION 'lead values changed while the organization was suspended';
  END IF;
  IF (
    SELECT count(*)
    FROM public.leads
    WHERE id = lead_id
      AND organization_id = org_id
  ) <> 1 THEN
    RAISE EXCEPTION 'lead row was removed while the organization was suspended';
  END IF;

  v_result := public.mutate_organization_entitlement(
    org_id,
    'reactivate',
    'platform_admin'
  );
  IF COALESCE((v_result->>'ok')::boolean, false) IS NOT TRUE
     OR v_result->>'status' IS DISTINCT FROM 'active'
     OR v_result->>'access_source' IS DISTINCT FROM 'manual_grant' THEN
    RAISE EXCEPTION 'reactivate did not return active/manual_grant: %', v_result;
  END IF;

  SELECT status, access_source
  INTO v_status, v_source
  FROM public.organization_entitlements
  WHERE organization_id = org_id;
  IF v_status IS DISTINCT FROM 'active'
     OR v_source IS DISTINCT FROM 'manual_grant' THEN
    RAISE EXCEPTION 'entitlement row was not active/manual_grant after reactivation';
  END IF;

  IF pg_temp.visible_lead_count(user_id, lead_id) <> 1 THEN
    RAISE EXCEPTION 'reactivated member could not read the lead';
  END IF;
  IF pg_temp.visible_lead_values(user_id, lead_id) IS DISTINCT FROM lead_values THEN
    RAISE EXCEPTION 'reactivated member read unexpected lead values';
  END IF;

  SELECT first_name || '|' || last_name || '|' || email
  INTO v_stored
  FROM public.leads
  WHERE id = lead_id;
  IF v_stored IS DISTINCT FROM lead_values THEN
    RAISE EXCEPTION 'lead values changed after reactivation';
  END IF;
END;
$$;

ROLLBACK;
