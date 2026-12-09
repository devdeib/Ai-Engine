-- Disposable tables the real entitlement RLS migration attaches policies to.
-- Not a production migration and not an access rule. The access rule is
-- public.organization_entitlement_allows_access from
-- 20261203131726_organization_entitlement_rls.sql.
-- auth.uid() matches the other disposable PostgreSQL suite: PostgREST's
-- request.jwt.claims subject.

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

GRANT USAGE ON SCHEMA auth TO authenticated, service_role;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'member_role') THEN
    CREATE TYPE public.member_role AS ENUM ('owner', 'admin', 'agent');
  END IF;
END;
$$;

CREATE TABLE public.organization_members (
  organization_id UUID NOT NULL REFERENCES public.organizations (id),
  user_id UUID NOT NULL REFERENCES auth.users (id),
  role public.member_role NOT NULL,
  PRIMARY KEY (organization_id, user_id)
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

CREATE TABLE public.leads (
  id UUID PRIMARY KEY,
  organization_id UUID NOT NULL REFERENCES public.organizations (id),
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  email TEXT NOT NULL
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
  organization_id UUID NOT NULL
);

CREATE TABLE public.appointments (
  id UUID PRIMARY KEY,
  organization_id UUID NOT NULL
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
  organization_id UUID PRIMARY KEY
);

ALTER TABLE public.organization_members ENABLE ROW LEVEL SECURITY;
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
ALTER TABLE public.channel_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.channel_message_refs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.channel_delivery_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_sales_profiles ENABLE ROW LEVEL SECURITY;

GRANT SELECT, UPDATE, DELETE ON public.leads TO authenticated;
