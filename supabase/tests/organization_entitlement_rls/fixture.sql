-- Disposable schema for organization entitlement RLS tests.
-- Not a production migration. auth.uid() reads request.jwt.claims like PostgREST.

DROP SCHEMA IF EXISTS auth CASCADE;
DROP SCHEMA IF EXISTS public CASCADE;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOLOGIN NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    CREATE ROLE service_role NOLOGIN NOINHERIT BYPASSRLS;
  END IF;
END;
$$;

ALTER ROLE service_role BYPASSRLS;

CREATE SCHEMA public;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

CREATE SCHEMA auth;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION auth.uid()
RETURNS UUID
LANGUAGE sql
STABLE
AS $$
  SELECT CASE
    WHEN COALESCE(current_setting('request.jwt.claims', true), '') = '' THEN NULL
    ELSE (current_setting('request.jwt.claims', true)::jsonb ->> 'sub')::uuid
  END;
$$;

CREATE TABLE auth.users (
  id UUID PRIMARY KEY
);

CREATE TYPE public.member_role AS ENUM ('owner', 'admin', 'agent');

CREATE TABLE public.organizations (
  id UUID PRIMARY KEY,
  deleted_at TIMESTAMPTZ
);

CREATE TABLE public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users (id)
);

CREATE TABLE public.organization_members (
  organization_id UUID NOT NULL REFERENCES public.organizations (id),
  user_id UUID NOT NULL REFERENCES auth.users (id),
  role public.member_role NOT NULL,
  PRIMARY KEY (organization_id, user_id)
);

CREATE TABLE public.organization_entitlements (
  organization_id UUID PRIMARY KEY REFERENCES public.organizations (id),
  status TEXT NOT NULL,
  access_source TEXT NOT NULL
);

CREATE TABLE public.leads (
  id UUID PRIMARY KEY,
  organization_id UUID NOT NULL REFERENCES public.organizations (id)
);

CREATE TABLE public.lead_activities (
  id UUID PRIMARY KEY,
  organization_id UUID NOT NULL
);

CREATE TABLE public.conversations (
  id UUID PRIMARY KEY,
  organization_id UUID NOT NULL
);

CREATE TABLE public.messages (
  id UUID PRIMARY KEY,
  organization_id UUID NOT NULL
);

CREATE TABLE public.lead_follow_ups (
  id UUID PRIMARY KEY,
  organization_id UUID NOT NULL,
  marker TEXT
);

CREATE TABLE public.appointments (
  id UUID PRIMARY KEY,
  organization_id UUID NOT NULL,
  marker TEXT
);

CREATE TABLE public.ai_execution_jobs (
  id UUID PRIMARY KEY,
  organization_id UUID NOT NULL
);

CREATE TABLE public.ai_tool_actions (
  id UUID PRIMARY KEY,
  organization_id UUID NOT NULL
);

CREATE TABLE public.ai_sales_analyses (
  id UUID PRIMARY KEY,
  organization_id UUID NOT NULL
);

CREATE TABLE public.ai_sales_recommendations (
  id UUID PRIMARY KEY,
  organization_id UUID NOT NULL
);

CREATE TABLE public.channel_accounts (
  id UUID PRIMARY KEY,
  organization_id UUID NOT NULL,
  marker TEXT
);

CREATE TABLE public.channel_account_secrets (
  id UUID PRIMARY KEY,
  organization_id UUID NOT NULL
);

CREATE TABLE public.channel_identities (
  id UUID PRIMARY KEY,
  organization_id UUID NOT NULL
);

CREATE TABLE public.channel_message_refs (
  id UUID PRIMARY KEY,
  organization_id UUID NOT NULL
);

CREATE TABLE public.channel_delivery_jobs (
  id UUID PRIMARY KEY,
  organization_id UUID NOT NULL
);

CREATE TABLE public.organization_sales_profiles (
  organization_id UUID PRIMARY KEY,
  marker TEXT
);

CREATE OR REPLACE FUNCTION public.auth_user_role_in_org(p_organization_id UUID)
RETURNS public.member_role
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role
  FROM public.organization_members
  WHERE organization_id = p_organization_id
    AND user_id = auth.uid()
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.auth_user_role_in_org(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.auth_user_role_in_org(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.auth_user_role_in_org(UUID) TO service_role;

ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_entitlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lead_activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lead_follow_ups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.appointments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_execution_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_tool_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_sales_analyses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_sales_recommendations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.channel_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.channel_account_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.channel_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.channel_message_refs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.channel_delivery_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_sales_profiles ENABLE ROW LEVEL SECURITY;

-- Profiles are not tenant-entitlement tables. Last definition:
-- 20260819000001_foundation.sql
CREATE POLICY "profiles: owner can select"
  ON public.profiles
  FOR SELECT
  USING (id = auth.uid());

CREATE POLICY "profiles: owner can update"
  ON public.profiles
  FOR UPDATE
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

-- Pre-migration tenant policies. Each block is the last CREATE POLICY in
-- migration history before 20261203131726_organization_entitlement_rls.sql.
-- The entitlement migration must replace these, not leave them beside a
-- second permissive policy.

-- 20260819000002_fix_organization_members_rls.sql
CREATE POLICY "organizations: members can select"
  ON public.organizations
  FOR SELECT
  USING (
    public.auth_user_role_in_org(id) IS NOT NULL
    AND deleted_at IS NULL
  );

CREATE POLICY "organizations: owners and admins can update"
  ON public.organizations
  FOR UPDATE
  USING (
    public.auth_user_role_in_org(id) IN ('owner', 'admin')
  )
  WITH CHECK (
    public.auth_user_role_in_org(id) IN ('owner', 'admin')
  );

CREATE POLICY "organization_members: members can select own org"
  ON public.organization_members
  FOR SELECT
  USING (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
  );

CREATE POLICY "organization_members: owners and admins can insert"
  ON public.organization_members
  FOR INSERT
  WITH CHECK (
    public.auth_user_role_in_org(organization_id) IN ('owner', 'admin')
  );

CREATE POLICY "organization_members: owners and admins can update"
  ON public.organization_members
  FOR UPDATE
  USING (
    public.auth_user_role_in_org(organization_id) IN ('owner', 'admin')
  );

CREATE POLICY "organization_members: owners and admins can delete"
  ON public.organization_members
  FOR DELETE
  USING (
    public.auth_user_role_in_org(organization_id) IN ('owner', 'admin')
  );

-- 20260819000003_leads.sql
CREATE POLICY "leads: members can select"
  ON public.leads
  FOR SELECT
  USING (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
  );

CREATE POLICY "leads: members can insert"
  ON public.leads
  FOR INSERT
  WITH CHECK (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
  );

CREATE POLICY "leads: members can update"
  ON public.leads
  FOR UPDATE
  USING (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
  )
  WITH CHECK (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
  );

CREATE POLICY "leads: owners and admins can delete"
  ON public.leads
  FOR DELETE
  USING (
    public.auth_user_role_in_org(organization_id) IN ('owner', 'admin')
  );

-- 20260820000001_lead_activities.sql
CREATE POLICY "lead_activities: members can select"
  ON public.lead_activities
  FOR SELECT
  USING (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
  );

CREATE POLICY "lead_activities: members can insert"
  ON public.lead_activities
  FOR INSERT
  WITH CHECK (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
  );

-- 20260820000002_conversations.sql
CREATE POLICY "conversations: members can select"
  ON public.conversations
  FOR SELECT
  USING (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
  );

CREATE POLICY "conversations: members can insert"
  ON public.conversations
  FOR INSERT
  WITH CHECK (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
  );

CREATE POLICY "conversations: members can update"
  ON public.conversations
  FOR UPDATE
  USING (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
  )
  WITH CHECK (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
  );

CREATE POLICY "messages: members can select"
  ON public.messages
  FOR SELECT
  USING (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
  );

CREATE POLICY "messages: members can insert"
  ON public.messages
  FOR INSERT
  WITH CHECK (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
  );

-- 20260820000003_lead_follow_ups.sql
CREATE POLICY "lead_follow_ups: members can select"
  ON public.lead_follow_ups
  FOR SELECT
  USING (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
  );

CREATE POLICY "lead_follow_ups: members can insert"
  ON public.lead_follow_ups
  FOR INSERT
  WITH CHECK (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
  );

CREATE POLICY "lead_follow_ups: members can update"
  ON public.lead_follow_ups
  FOR UPDATE
  USING (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
  )
  WITH CHECK (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
  );

-- 20260820000004_appointments.sql
CREATE POLICY "appointments: members can select"
  ON public.appointments
  FOR SELECT
  USING (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
  );

CREATE POLICY "appointments: members can insert"
  ON public.appointments
  FOR INSERT
  WITH CHECK (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
  );

CREATE POLICY "appointments: members can update"
  ON public.appointments
  FOR UPDATE
  USING (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
  )
  WITH CHECK (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
  );

-- 20260822000001_ai_execution_jobs.sql
CREATE POLICY "ai_execution_jobs: members can select"
  ON public.ai_execution_jobs
  FOR SELECT
  USING (public.auth_user_role_in_org(organization_id) IS NOT NULL);

CREATE POLICY "ai_execution_jobs: members can insert"
  ON public.ai_execution_jobs
  FOR INSERT
  WITH CHECK (public.auth_user_role_in_org(organization_id) IS NOT NULL);

CREATE POLICY "ai_execution_jobs: members can update"
  ON public.ai_execution_jobs
  FOR UPDATE
  USING (public.auth_user_role_in_org(organization_id) IS NOT NULL)
  WITH CHECK (public.auth_user_role_in_org(organization_id) IS NOT NULL);

-- 20260822000002_ai_tool_actions.sql
CREATE POLICY "ai_tool_actions: members can select"
  ON public.ai_tool_actions
  FOR SELECT
  USING (public.auth_user_role_in_org(organization_id) IS NOT NULL);

CREATE POLICY "ai_tool_actions: members can insert"
  ON public.ai_tool_actions
  FOR INSERT
  WITH CHECK (public.auth_user_role_in_org(organization_id) IS NOT NULL);

CREATE POLICY "ai_tool_actions: members can update"
  ON public.ai_tool_actions
  FOR UPDATE
  USING (public.auth_user_role_in_org(organization_id) IS NOT NULL)
  WITH CHECK (public.auth_user_role_in_org(organization_id) IS NOT NULL);

-- 20260822000003_ai_sales_analyses.sql
CREATE POLICY "ai_sales_analyses: members can select"
  ON public.ai_sales_analyses
  FOR SELECT
  USING (public.auth_user_role_in_org(organization_id) IS NOT NULL);

CREATE POLICY "ai_sales_analyses: members can insert"
  ON public.ai_sales_analyses
  FOR INSERT
  WITH CHECK (public.auth_user_role_in_org(organization_id) IS NOT NULL);

CREATE POLICY "ai_sales_analyses: members can update"
  ON public.ai_sales_analyses
  FOR UPDATE
  USING (public.auth_user_role_in_org(organization_id) IS NOT NULL)
  WITH CHECK (public.auth_user_role_in_org(organization_id) IS NOT NULL);

-- 20260822000004_ai_sales_recommendations.sql
CREATE POLICY "ai_sales_recommendations: members can select"
  ON public.ai_sales_recommendations
  FOR SELECT
  USING (public.auth_user_role_in_org(organization_id) IS NOT NULL);

CREATE POLICY "ai_sales_recommendations: members can insert"
  ON public.ai_sales_recommendations
  FOR INSERT
  WITH CHECK (public.auth_user_role_in_org(organization_id) IS NOT NULL);

CREATE POLICY "ai_sales_recommendations: members can update"
  ON public.ai_sales_recommendations
  FOR UPDATE
  USING (public.auth_user_role_in_org(organization_id) IS NOT NULL)
  WITH CHECK (public.auth_user_role_in_org(organization_id) IS NOT NULL);

-- 20260827000002_channel_substrate.sql, with INSERT/UPDATE replaced by
-- 20260830000001_channel_account_lifecycle_rls.sql
CREATE POLICY "channel_accounts: members can select"
  ON public.channel_accounts
  FOR SELECT
  USING (public.auth_user_role_in_org(organization_id) IS NOT NULL);

CREATE POLICY "channel_accounts: owners and admins can insert"
  ON public.channel_accounts
  FOR INSERT
  WITH CHECK (public.auth_user_role_in_org(organization_id) IN ('owner', 'admin'));

CREATE POLICY "channel_accounts: owners and admins can update"
  ON public.channel_accounts
  FOR UPDATE
  USING (public.auth_user_role_in_org(organization_id) IN ('owner', 'admin'))
  WITH CHECK (public.auth_user_role_in_org(organization_id) IN ('owner', 'admin'));

-- 20260827000002_channel_substrate.sql and 20260830000002_channel_identity_attach.sql
CREATE POLICY "channel_identities: members can select"
  ON public.channel_identities
  FOR SELECT
  USING (public.auth_user_role_in_org(organization_id) IS NOT NULL);

CREATE POLICY "channel_identities: members can update"
  ON public.channel_identities
  FOR UPDATE
  USING (public.auth_user_role_in_org(organization_id) IS NOT NULL)
  WITH CHECK (public.auth_user_role_in_org(organization_id) IS NOT NULL);

CREATE POLICY "channel_message_refs: members can select"
  ON public.channel_message_refs
  FOR SELECT
  USING (public.auth_user_role_in_org(organization_id) IS NOT NULL);

CREATE POLICY "channel_delivery_jobs: members can select"
  ON public.channel_delivery_jobs
  FOR SELECT
  USING (public.auth_user_role_in_org(organization_id) IS NOT NULL);

CREATE POLICY "channel_delivery_jobs: members can insert"
  ON public.channel_delivery_jobs
  FOR INSERT
  WITH CHECK (public.auth_user_role_in_org(organization_id) IS NOT NULL);

CREATE POLICY "channel_delivery_jobs: members can update"
  ON public.channel_delivery_jobs
  FOR UPDATE
  USING (public.auth_user_role_in_org(organization_id) IS NOT NULL)
  WITH CHECK (public.auth_user_role_in_org(organization_id) IS NOT NULL);

-- 20260831000001_organization_sales_profiles.sql
CREATE POLICY "organization_sales_profiles: members can select"
  ON public.organization_sales_profiles
  FOR SELECT
  USING (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
  );

CREATE POLICY "organization_sales_profiles: owners and admins can insert"
  ON public.organization_sales_profiles
  FOR INSERT
  WITH CHECK (
    public.auth_user_role_in_org(organization_id) IN ('owner', 'admin')
  );

CREATE POLICY "organization_sales_profiles: owners and admins can update"
  ON public.organization_sales_profiles
  FOR UPDATE
  USING (
    public.auth_user_role_in_org(organization_id) IN ('owner', 'admin')
  )
  WITH CHECK (
    public.auth_user_role_in_org(organization_id) IN ('owner', 'admin')
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO service_role;
REVOKE ALL ON TABLE public.organization_entitlements FROM anon;
REVOKE ALL ON TABLE public.organization_entitlements FROM authenticated;

INSERT INTO auth.users (id) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa7'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa8'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa9'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa10'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa12'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa13');

INSERT INTO public.organizations (id, deleted_at) VALUES
  ('11111111-1111-4111-8111-111111111111', NULL),
  ('22222222-2222-4222-8222-222222222222', NULL),
  ('33333333-3333-4333-8333-333333333333', NULL),
  ('44444444-4444-4444-8444-444444444444', NULL),
  ('55555555-5555-4555-8555-555555555555', NULL),
  ('66666666-6666-4666-8666-666666666666', NULL),
  ('77777777-7777-4777-8777-777777777777', '2026-12-03 00:00:00+00'),
  ('88888888-8888-4888-8888-888888888888', NULL),
  ('99999999-9999-4999-8999-999999999999', NULL);

INSERT INTO public.organization_entitlements (organization_id, status, access_source) VALUES
  ('11111111-1111-4111-8111-111111111111', 'active', 'manual_grant'),
  ('22222222-2222-4222-8222-222222222222', 'active', 'pilot_free'),
  ('33333333-3333-4333-8333-333333333333', 'suspended', 'manual_grant'),
  ('44444444-4444-4444-8444-444444444444', 'pending', 'manual_grant'),
  ('55555555-5555-4555-8555-555555555555', 'expired', 'paid'),
  ('77777777-7777-4777-8777-777777777777', 'active', 'manual_grant'),
  ('88888888-8888-4888-8888-888888888888', 'active', 'trial'),
  ('99999999-9999-4999-8999-999999999999', 'active', 'none');

INSERT INTO public.organization_members (organization_id, user_id, role) VALUES
  ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'owner'),
  ('22222222-2222-4222-8222-222222222222', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa9', 'agent'),
  ('33333333-3333-4333-8333-333333333333', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3', 'owner'),
  ('44444444-4444-4444-8444-444444444444', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4', 'owner'),
  ('55555555-5555-4555-8555-555555555555', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5', 'owner'),
  ('66666666-6666-4666-8666-666666666666', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6', 'owner'),
  ('77777777-7777-4777-8777-777777777777', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa7', 'owner'),
  ('88888888-8888-4888-8888-888888888888', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa8', 'owner'),
  ('99999999-9999-4999-8999-999999999999', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'owner'),
  ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa10', 'agent'),
  ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa13', 'admin'),
  ('22222222-2222-4222-8222-222222222222', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11', 'owner');

INSERT INTO public.lead_follow_ups (id, organization_id, marker) VALUES
  ('f0f0f0f0-f0f0-40f0-80f0-f0f0f0f0f0a1', '11111111-1111-4111-8111-111111111111', 'follow-a'),
  ('f0f0f0f0-f0f0-40f0-80f0-f0f0f0f0f0b2', '22222222-2222-4222-8222-222222222222', 'follow-b'),
  ('f0f0f0f0-f0f0-40f0-80f0-f0f0f0f0f0c3', '33333333-3333-4333-8333-333333333333', 'follow-suspended'),
  ('f0f0f0f0-f0f0-40f0-80f0-f0f0f0f0f0d4', '77777777-7777-4777-8777-777777777777', 'follow-deleted');

INSERT INTO public.appointments (id, organization_id, marker) VALUES
  ('a0a0a0a0-a0a0-40a0-80a0-a0a0a0a0a0a1', '11111111-1111-4111-8111-111111111111', 'appt-a'),
  ('a0a0a0a0-a0a0-40a0-80a0-a0a0a0a0a0b2', '22222222-2222-4222-8222-222222222222', 'appt-b'),
  ('a0a0a0a0-a0a0-40a0-80a0-a0a0a0a0a0c3', '33333333-3333-4333-8333-333333333333', 'appt-suspended');

INSERT INTO public.channel_accounts (id, organization_id, marker) VALUES
  ('c0c0c0c0-c0c0-40c0-80c0-c0c0c0c0c0a1', '11111111-1111-4111-8111-111111111111', 'channel-a'),
  ('c0c0c0c0-c0c0-40c0-80c0-c0c0c0c0c0b2', '22222222-2222-4222-8222-222222222222', 'channel-b'),
  ('c0c0c0c0-c0c0-40c0-80c0-c0c0c0c0c0c3', '33333333-3333-4333-8333-333333333333', 'channel-suspended');

INSERT INTO public.organization_sales_profiles (organization_id, marker) VALUES
  ('11111111-1111-4111-8111-111111111111', 'profile-a'),
  ('22222222-2222-4222-8222-222222222222', 'profile-b'),
  ('33333333-3333-4333-8333-333333333333', 'profile-suspended');

INSERT INTO public.leads (id, organization_id) VALUES
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', '11111111-1111-4111-8111-111111111111'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2', '22222222-2222-4222-8222-222222222222'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3', '33333333-3333-4333-8333-333333333333'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb4', '44444444-4444-4444-8444-444444444444'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb5', '55555555-5555-4555-8555-555555555555'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb6', '66666666-6666-4666-8666-666666666666'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb7', '77777777-7777-4777-8777-777777777777'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb8', '88888888-8888-4888-8888-888888888888'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb9', '99999999-9999-4999-8999-999999999999');

INSERT INTO public.messages (id, organization_id) VALUES
  ('cccccccc-cccc-4ccc-8ccc-ccccccccccc1', '11111111-1111-4111-8111-111111111111'),
  ('cccccccc-cccc-4ccc-8ccc-ccccccccccc3', '33333333-3333-4333-8333-333333333333');

INSERT INTO public.profiles (id) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1');
