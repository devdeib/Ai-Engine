-- Test-only prerequisite. Not a production migration.
-- service_role receives SELECT and BYPASSRLS, matching Supabase. The table
-- has RLS enabled and no policies, so a role without bypass sees nothing.

DROP SCHEMA IF EXISTS public CASCADE;

DROP ROLE IF EXISTS anon;
DROP ROLE IF EXISTS authenticated;
DROP ROLE IF EXISTS service_role;

CREATE ROLE anon NOLOGIN NOINHERIT;
CREATE ROLE authenticated NOLOGIN NOINHERIT;
CREATE ROLE service_role NOLOGIN NOINHERIT BYPASSRLS;

CREATE SCHEMA public;
GRANT USAGE ON SCHEMA public TO PUBLIC;

CREATE TABLE public.organizations (
  id UUID PRIMARY KEY
);

CREATE TABLE public.organization_members (
  id UUID PRIMARY KEY,
  organization_id UUID NOT NULL REFERENCES public.organizations (id),
  user_id UUID NOT NULL,
  role TEXT NOT NULL
);

ALTER TABLE public.organization_members ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON TABLE public.organization_members TO service_role;

INSERT INTO public.organizations (id)
VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'),
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc');

INSERT INTO public.organization_members (id, organization_id, user_id, role)
VALUES
  (
    '10000000-0000-4000-8000-000000000001',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    '11111111-1111-4111-8111-111111111111',
    'owner'
  ),
  (
    '10000000-0000-4000-8000-000000000002',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    '22222222-2222-4222-8222-222222222222',
    'agent'
  ),
  (
    '10000000-0000-4000-8000-000000000003',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    '33333333-3333-4333-8333-333333333333',
    'admin'
  ),
  (
    '10000000-0000-4000-8000-000000000004',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    '44444444-4444-4444-8444-444444444444',
    'owner'
  );
