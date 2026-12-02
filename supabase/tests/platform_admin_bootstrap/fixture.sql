-- Test-only prerequisite for the platform-admin bootstrap migration.
-- This is not a production migration. It recreates the minimum Supabase-shaped
-- roles and the platform-admin tables that
-- 20261202134220_organization_entitlements.sql already created in real
-- environments. auth.users is only an id column; GoTrue is not running.

DROP SCHEMA IF EXISTS auth CASCADE;
DROP SCHEMA IF EXISTS public CASCADE;

DROP ROLE IF EXISTS anon;
DROP ROLE IF EXISTS authenticated;
DROP ROLE IF EXISTS service_role;

DROP ROLE IF EXISTS bootstrap_public_probe;

CREATE ROLE anon NOLOGIN NOINHERIT;
CREATE ROLE authenticated NOLOGIN NOINHERIT;
CREATE ROLE service_role NOLOGIN NOINHERIT BYPASSRLS;
CREATE ROLE bootstrap_public_probe NOLOGIN;

CREATE SCHEMA public;
GRANT USAGE ON SCHEMA public TO PUBLIC;

CREATE SCHEMA auth;

CREATE TABLE auth.users (
  id UUID PRIMARY KEY
);

CREATE TABLE public.platform_admins (
  user_id            UUID        PRIMARY KEY
                                   REFERENCES auth.users (id)
                                   ON DELETE CASCADE,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by_user_id UUID        REFERENCES auth.users (id) ON DELETE SET NULL,
  notes              TEXT
                                   CHECK (
                                     notes IS NULL
                                     OR char_length(notes) <= 2000
                                   )
);

CREATE TABLE public.platform_admin_events (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id   UUID,
  action          TEXT        NOT NULL
                                CHECK (action IN (
                                  'bootstrap',
                                  'grant_admin',
                                  'revoke_admin'
                                )),
  target_user_id  UUID        NOT NULL,
  metadata        JSONB       NOT NULL DEFAULT '{}'::jsonb,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX platform_admin_events_target_created_idx
  ON public.platform_admin_events (target_user_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.deny_append_only_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'append-only table % does not allow %', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER platform_admin_events_append_only
  BEFORE UPDATE OR DELETE ON public.platform_admin_events
  FOR EACH ROW EXECUTE FUNCTION public.deny_append_only_mutation();

ALTER TABLE public.platform_admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_admin_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.platform_admins FROM PUBLIC;
REVOKE ALL ON TABLE public.platform_admins FROM anon;
REVOKE ALL ON TABLE public.platform_admins FROM authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.platform_admins TO service_role;

REVOKE ALL ON TABLE public.platform_admin_events FROM PUBLIC;
REVOKE ALL ON TABLE public.platform_admin_events FROM anon;
REVOKE ALL ON TABLE public.platform_admin_events FROM authenticated;
GRANT SELECT, INSERT ON TABLE public.platform_admin_events TO service_role;
