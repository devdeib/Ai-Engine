-- Test-only prerequisite. Not a production migration.
-- auth.users includes columns the function must not return.

DROP SCHEMA IF EXISTS auth CASCADE;
DROP SCHEMA IF EXISTS public CASCADE;

DROP ROLE IF EXISTS anon;
DROP ROLE IF EXISTS authenticated;
DROP ROLE IF EXISTS service_role;

CREATE ROLE anon NOLOGIN NOINHERIT;
CREATE ROLE authenticated NOLOGIN NOINHERIT;
CREATE ROLE service_role NOLOGIN NOINHERIT;

CREATE SCHEMA public;
GRANT USAGE ON SCHEMA public TO PUBLIC;

CREATE SCHEMA auth;
REVOKE ALL ON SCHEMA auth FROM PUBLIC;
REVOKE ALL ON SCHEMA auth FROM anon;
REVOKE ALL ON SCHEMA auth FROM authenticated;
REVOKE ALL ON SCHEMA auth FROM service_role;

CREATE TABLE auth.users (
  id UUID PRIMARY KEY,
  email TEXT,
  email_confirmed_at TIMESTAMPTZ,
  encrypted_password TEXT,
  raw_user_meta_data JSONB,
  confirmation_token TEXT
);

REVOKE ALL ON TABLE auth.users FROM PUBLIC;
REVOKE ALL ON TABLE auth.users FROM anon;
REVOKE ALL ON TABLE auth.users FROM authenticated;
REVOKE ALL ON TABLE auth.users FROM service_role;

INSERT INTO auth.users (
  id,
  email,
  email_confirmed_at,
  encrypted_password,
  raw_user_meta_data,
  confirmation_token
)
VALUES
  (
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'ada@example.com',
    '2026-12-01 10:00:00+00',
    'secret-hash-ada',
    '{"full_name":"Ada Lovelace"}'::jsonb,
    'confirm-token-ada'
  ),
  (
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    'grace@example.com',
    NULL,
    'secret-hash-grace',
    '{"full_name":"Grace Hopper"}'::jsonb,
    'confirm-token-grace'
  ),
  (
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    NULL,
    NULL,
    'secret-hash-blank',
    '{}'::jsonb,
    'confirm-token-blank'
  );
