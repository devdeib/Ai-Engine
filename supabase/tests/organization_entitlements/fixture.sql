-- Test-only prerequisite for the organization entitlement SQL suite.
-- This is not a production migration. It creates the roles and the
-- organizations table that the real entitlement migrations reference.
-- The entitlement functions themselves come from those migrations.

DROP SCHEMA IF EXISTS auth CASCADE;
DROP SCHEMA IF EXISTS public CASCADE;

DROP ROLE IF EXISTS anon;
DROP ROLE IF EXISTS authenticated;
DROP ROLE IF EXISTS service_role;

CREATE ROLE anon NOLOGIN NOINHERIT;
CREATE ROLE authenticated NOLOGIN NOINHERIT;
CREATE ROLE service_role NOLOGIN NOINHERIT BYPASSRLS;

CREATE SCHEMA public;
GRANT USAGE ON SCHEMA public TO PUBLIC;

CREATE SCHEMA auth;

CREATE TABLE auth.users (
  id UUID PRIMARY KEY
);

CREATE OR REPLACE FUNCTION public.handle_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

CREATE TABLE public.organizations (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  name        TEXT        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 255),
  slug        TEXT        NOT NULL
                            CHECK (slug ~ '^[a-z0-9-]+$')
                            CHECK (char_length(slug) BETWEEN 2 AND 63),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at  TIMESTAMPTZ
);

CREATE UNIQUE INDEX organizations_slug_unique
  ON public.organizations (slug)
  WHERE deleted_at IS NULL;

CREATE INDEX organizations_deleted_at_idx
  ON public.organizations (deleted_at);

CREATE TRIGGER organizations_updated_at
  BEFORE UPDATE ON public.organizations
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
