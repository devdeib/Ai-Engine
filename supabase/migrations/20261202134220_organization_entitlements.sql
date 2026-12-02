-- =============================================================================
-- Migration: Organization entitlement + platform admin schema (PR1)
-- Created:   2026-12-02
-- Version:   20261202134220 (matches Supabase Production schema_migrations)
-- Depends-on: 20261202000001_signup_resend_rate_limits.sql
--             20261201000001_company_onboarding.sql
--
-- PURPOSE
-- -------
-- Introduce commercial entitlement lifecycle tables, singleton pilot quota,
-- append-only audit events, platform-admin tables, and SECURITY DEFINER RPCs
-- that mutate entitlement + quota + audit atomically.
--
-- PR1 BOUNDARIES
-- --------------
-- Schema + RPCs + backfill only. No enforcement call sites. No signup /
-- API / dashboard / AI / webhook / delivery wiring in this migration.
--
-- CRITICAL INVARIANTS
-- -------------------
-- * Max two organizations with access_source = 'pilot_free'.
-- * Pilot-affecting ops serialize on SELECT ... FOR UPDATE of quota id = 1.
-- * admitted_count is recounted from organization_entitlements (source of truth).
-- * Source transitions preserve status = 'suspended'; only reactivate clears it.
-- * organization_entitlement_events.organization_id has NO FK (audit durability).
-- * organization_entitlements.organization_id uses ON DELETE RESTRICT.
-- * Do NOT create UNIQUE ((true)) WHERE access_source = 'pilot_free'.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. TABLES
-- ---------------------------------------------------------------------------

CREATE TABLE public.organization_entitlements (
  organization_id   UUID        PRIMARY KEY
                                  REFERENCES public.organizations (id)
                                  ON DELETE RESTRICT,
  status            TEXT        NOT NULL
                                  CHECK (status IN ('active', 'suspended', 'expired', 'pending')),
  access_source     TEXT        NOT NULL
                                  CHECK (access_source IN (
                                    'pilot_free',
                                    'manual_grant',
                                    'trial',
                                    'paid',
                                    'none'
                                  )),
  expires_at        TIMESTAMPTZ,
  suspended_at      TIMESTAMPTZ,
  suspended_reason  TEXT
                                  CHECK (
                                    suspended_reason IS NULL
                                    OR char_length(suspended_reason) BETWEEN 1 AND 500
                                  ),
  reactivated_at    TIMESTAMPTZ,
  granted_by_user_id UUID       REFERENCES auth.users (id) ON DELETE SET NULL,
  notes             TEXT
                                  CHECK (
                                    notes IS NULL
                                    OR char_length(notes) <= 2000
                                  ),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT organization_entitlements_suspend_fields_chk
    CHECK (
      (status = 'suspended' AND suspended_at IS NOT NULL)
      OR (status <> 'suspended')
    )
);

CREATE INDEX organization_entitlements_status_idx
  ON public.organization_entitlements (status);

CREATE INDEX organization_entitlements_expires_at_idx
  ON public.organization_entitlements (expires_at)
  WHERE expires_at IS NOT NULL;

-- Non-unique helper index for pilot rows (NOT a single-row unique index).
CREATE INDEX organization_entitlements_pilot_free_idx
  ON public.organization_entitlements (access_source)
  WHERE access_source = 'pilot_free';

CREATE TRIGGER organization_entitlements_updated_at
  BEFORE UPDATE ON public.organization_entitlements
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

CREATE TABLE public.organization_entitlement_pilot_quota (
  id                     SMALLINT    PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  admitted_count         INTEGER     NOT NULL DEFAULT 0
                                       CHECK (admitted_count >= 0 AND admitted_count <= 2),
  public_signup_enabled  BOOLEAN     NOT NULL DEFAULT TRUE,
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER organization_entitlement_pilot_quota_updated_at
  BEFORE UPDATE ON public.organization_entitlement_pilot_quota
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

INSERT INTO public.organization_entitlement_pilot_quota (
  id,
  admitted_count,
  public_signup_enabled
)
VALUES (1, 0, TRUE)
ON CONFLICT (id) DO NOTHING;

-- Durable audit: organization_id has NO foreign key by design.
CREATE TABLE public.organization_entitlement_events (
  id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  UUID        NOT NULL,
  actor_type       TEXT        NOT NULL
                                 CHECK (actor_type IN (
                                   'platform_admin',
                                   'system',
                                   'signup',
                                   'bootstrap'
                                 )),
  actor_user_id    UUID,
  action           TEXT        NOT NULL
                                 CHECK (char_length(action) BETWEEN 1 AND 100),
  from_status      TEXT,
  to_status        TEXT,
  from_access_source TEXT,
  to_access_source TEXT,
  from_expires_at  TIMESTAMPTZ,
  to_expires_at    TIMESTAMPTZ,
  reason           TEXT
                                 CHECK (
                                   reason IS NULL
                                   OR char_length(reason) <= 500
                                 ),
  metadata         JSONB       NOT NULL DEFAULT '{}'::jsonb,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX organization_entitlement_events_org_created_idx
  ON public.organization_entitlement_events (organization_id, created_at DESC);

CREATE INDEX organization_entitlement_events_action_created_idx
  ON public.organization_entitlement_events (action, created_at DESC);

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

-- ---------------------------------------------------------------------------
-- 2. APPEND-ONLY GUARDS (event tables)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.deny_append_only_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'append-only table % does not allow %', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER organization_entitlement_events_append_only
  BEFORE UPDATE OR DELETE ON public.organization_entitlement_events
  FOR EACH ROW EXECUTE FUNCTION public.deny_append_only_mutation();

CREATE TRIGGER platform_admin_events_append_only
  BEFORE UPDATE OR DELETE ON public.platform_admin_events
  FOR EACH ROW EXECUTE FUNCTION public.deny_append_only_mutation();

-- ---------------------------------------------------------------------------
-- 3. RLS + GRANTS (fail closed for anon/authenticated)
-- ---------------------------------------------------------------------------

ALTER TABLE public.organization_entitlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_entitlement_pilot_quota ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_entitlement_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_admin_events ENABLE ROW LEVEL SECURITY;

-- No authenticated/anon policies on purpose: tenant clients cannot read or
-- mutate entitlement/admin tables directly. service_role bypasses RLS.

REVOKE ALL ON TABLE public.organization_entitlements FROM PUBLIC;
REVOKE ALL ON TABLE public.organization_entitlements FROM anon;
REVOKE ALL ON TABLE public.organization_entitlements FROM authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.organization_entitlements TO service_role;

REVOKE ALL ON TABLE public.organization_entitlement_pilot_quota FROM PUBLIC;
REVOKE ALL ON TABLE public.organization_entitlement_pilot_quota FROM anon;
REVOKE ALL ON TABLE public.organization_entitlement_pilot_quota FROM authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.organization_entitlement_pilot_quota TO service_role;

REVOKE ALL ON TABLE public.organization_entitlement_events FROM PUBLIC;
REVOKE ALL ON TABLE public.organization_entitlement_events FROM anon;
REVOKE ALL ON TABLE public.organization_entitlement_events FROM authenticated;
-- Append-only for application roles: no UPDATE/DELETE grant.
GRANT SELECT, INSERT ON TABLE public.organization_entitlement_events TO service_role;

REVOKE ALL ON TABLE public.platform_admins FROM PUBLIC;
REVOKE ALL ON TABLE public.platform_admins FROM anon;
REVOKE ALL ON TABLE public.platform_admins FROM authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.platform_admins TO service_role;

REVOKE ALL ON TABLE public.platform_admin_events FROM PUBLIC;
REVOKE ALL ON TABLE public.platform_admin_events FROM anon;
REVOKE ALL ON TABLE public.platform_admin_events FROM authenticated;
GRANT SELECT, INSERT ON TABLE public.platform_admin_events TO service_role;

-- ---------------------------------------------------------------------------
-- 4. INTERNAL HELPERS (not granted to anon/authenticated/service_role)
-- ---------------------------------------------------------------------------

-- STABLE (not IMMUTABLE): compares p_expires_at against NOW().
CREATE OR REPLACE FUNCTION public._entitlement_access_still_denied(
  p_status TEXT,
  p_access_source TEXT,
  p_expires_at TIMESTAMPTZ,
  p_org_deleted_at TIMESTAMPTZ
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
AS $$
  SELECT
    p_org_deleted_at IS NOT NULL
    OR p_status IS DISTINCT FROM 'active'
    OR p_access_source IS NULL
    OR p_access_source NOT IN ('pilot_free', 'manual_grant', 'trial', 'paid')
    OR (p_expires_at IS NOT NULL AND p_expires_at <= NOW());
$$;

CREATE OR REPLACE FUNCTION public._lock_pilot_quota()
RETURNS public.organization_entitlement_pilot_quota
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.organization_entitlement_pilot_quota%ROWTYPE;
BEGIN
  SELECT *
  INTO v_row
  FROM public.organization_entitlement_pilot_quota
  WHERE id = 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'organization_entitlement_pilot_quota singleton row missing'
      USING ERRCODE = 'data_exception';
  END IF;

  RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public._reconcile_pilot_quota()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count INTEGER;
BEGIN
  -- Caller must already hold FOR UPDATE on the singleton quota row.
  SELECT COUNT(*)::INTEGER
  INTO v_count
  FROM public.organization_entitlements
  WHERE access_source = 'pilot_free';

  IF v_count > 2 THEN
    RAISE EXCEPTION 'pilot quota would exceed maximum of 2 (count=%)', v_count
      USING ERRCODE = 'check_violation';
  END IF;

  UPDATE public.organization_entitlement_pilot_quota
  SET
    admitted_count = v_count,
    -- Never auto-enable signup. Only force-disable at capacity.
    public_signup_enabled = CASE
      WHEN v_count >= 2 THEN FALSE
      ELSE public_signup_enabled
    END,
    updated_at = NOW()
  WHERE id = 1;

  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public._insert_entitlement_event(
  p_organization_id UUID,
  p_actor_type TEXT,
  p_actor_user_id UUID,
  p_action TEXT,
  p_from_status TEXT,
  p_to_status TEXT,
  p_from_access_source TEXT,
  p_to_access_source TEXT,
  p_from_expires_at TIMESTAMPTZ,
  p_to_expires_at TIMESTAMPTZ,
  p_reason TEXT,
  p_metadata JSONB DEFAULT '{}'::jsonb
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id UUID;
BEGIN
  INSERT INTO public.organization_entitlement_events (
    organization_id,
    actor_type,
    actor_user_id,
    action,
    from_status,
    to_status,
    from_access_source,
    to_access_source,
    from_expires_at,
    to_expires_at,
    reason,
    metadata
  )
  VALUES (
    p_organization_id,
    p_actor_type,
    p_actor_user_id,
    p_action,
    p_from_status,
    p_to_status,
    p_from_access_source,
    p_to_access_source,
    p_from_expires_at,
    p_to_expires_at,
    p_reason,
    COALESCE(p_metadata, '{}'::jsonb)
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public._entitlement_error(
  p_code TEXT,
  p_message TEXT,
  p_details JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT jsonb_build_object(
    'ok', false,
    'error', jsonb_build_object(
      'code', p_code,
      'message', p_message,
      'details', COALESCE(p_details, '{}'::jsonb)
    )
  );
$$;

CREATE OR REPLACE FUNCTION public._entitlement_success(
  p_organization_id UUID,
  p_action TEXT,
  p_status TEXT,
  p_access_source TEXT,
  p_expires_at TIMESTAMPTZ,
  p_org_deleted_at TIMESTAMPTZ,
  p_idempotent BOOLEAN,
  p_event_id UUID,
  p_extra JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE sql
STABLE
AS $$
  SELECT jsonb_strip_nulls(
    jsonb_build_object(
      'ok', true,
      'organization_id', p_organization_id,
      'action', p_action,
      'status', p_status,
      'access_source', p_access_source,
      'expires_at', p_expires_at,
      'access_still_denied', public._entitlement_access_still_denied(
        p_status,
        p_access_source,
        p_expires_at,
        p_org_deleted_at
      ),
      'idempotent', p_idempotent,
      'event_id', p_event_id
    ) || COALESCE(p_extra, '{}'::jsonb)
  );
$$;

-- ---------------------------------------------------------------------------
-- 5. mutate_organization_entitlement
--    Implements §2.8 transitions exactly. Pilot ops lock + recount quota.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.mutate_organization_entitlement(
  p_organization_id UUID,
  p_action TEXT,
  p_actor_type TEXT DEFAULT 'platform_admin',
  p_actor_user_id UUID DEFAULT NULL,
  p_reason TEXT DEFAULT NULL,
  p_expires_at TIMESTAMPTZ DEFAULT NULL,
  p_clear_expires_at BOOLEAN DEFAULT FALSE,
  p_notes TEXT DEFAULT NULL,
  p_metadata JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org_deleted_at TIMESTAMPTZ;
  v_row public.organization_entitlements%ROWTYPE;
  v_from public.organization_entitlements%ROWTYPE;
  v_quota public.organization_entitlement_pilot_quota%ROWTYPE;
  v_pilot_ops BOOLEAN;
  v_event_id UUID;
  v_idempotent BOOLEAN := FALSE;
  v_new_status TEXT;
  v_new_source TEXT;
  v_new_expires TIMESTAMPTZ;
  v_count INTEGER;
BEGIN
  IF p_organization_id IS NULL THEN
    RETURN public._entitlement_error('INVALID_INPUT', 'organization_id is required');
  END IF;

  IF p_action IS NULL OR p_action NOT IN (
    'provision_pending',
    'pilot_admit',
    'grant_manual',
    'revoke_pilot',
    'revoke_grant',
    'suspend',
    'reactivate',
    'set_expiry',
    'expire'
  ) THEN
    RETURN public._entitlement_error('INVALID_ACTION', 'unsupported entitlement action');
  END IF;

  IF p_actor_type IS NULL OR p_actor_type NOT IN (
    'platform_admin', 'system', 'signup', 'bootstrap'
  ) THEN
    RETURN public._entitlement_error('INVALID_INPUT', 'invalid actor_type');
  END IF;

  v_pilot_ops := p_action IN (
    'pilot_admit',
    'revoke_pilot',
    'grant_manual',
    'revoke_grant'
  );

  IF v_pilot_ops THEN
    -- Quota-affecting lock order (matches try_admit / finalize):
    -- 1) quota singleton  2) organization FOR UPDATE  3) entitlement FOR UPDATE
    -- Organization deleted_at MUST be read after the quota lock so a concurrent
    -- finalize_signup_quota_loser soft-delete cannot be missed.
    v_quota := public._lock_pilot_quota();

    SELECT deleted_at
    INTO v_org_deleted_at
    FROM public.organizations
    WHERE id = p_organization_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RETURN public._entitlement_error('ORG_NOT_FOUND', 'organization not found');
    END IF;

    -- Soft-deleted organizations must not receive new pilot admissions.
    -- Other quota-affecting actions (revoke/grant) remain available.
    IF p_action = 'pilot_admit' AND v_org_deleted_at IS NOT NULL THEN
      RETURN public._entitlement_error(
        'ORG_DELETED',
        'pilot_admit rejected because the organization is soft-deleted'
      );
    END IF;
  ELSE
    -- Non-quota actions: existence check only (unchanged behavior).
    SELECT deleted_at
    INTO v_org_deleted_at
    FROM public.organizations
    WHERE id = p_organization_id;

    IF NOT FOUND THEN
      RETURN public._entitlement_error('ORG_NOT_FOUND', 'organization not found');
    END IF;
  END IF;

  SELECT *
  INTO v_row
  FROM public.organization_entitlements
  WHERE organization_id = p_organization_id
  FOR UPDATE;

  IF NOT FOUND THEN
    IF p_action = 'provision_pending' THEN
      INSERT INTO public.organization_entitlements (
        organization_id,
        status,
        access_source
      )
      VALUES (
        p_organization_id,
        'pending',
        'none'
      )
      RETURNING * INTO v_row;

      v_event_id := public._insert_entitlement_event(
        p_organization_id,
        p_actor_type,
        p_actor_user_id,
        'provision_pending',
        NULL,
        'pending',
        NULL,
        'none',
        NULL,
        NULL,
        p_reason,
        COALESCE(p_metadata, '{}'::jsonb)
      );

      RETURN public._entitlement_success(
        p_organization_id,
        p_action,
        v_row.status,
        v_row.access_source,
        v_row.expires_at,
        v_org_deleted_at,
        FALSE,
        v_event_id
      );
    END IF;

    RETURN public._entitlement_error(
      'ENTITLEMENT_NOT_FOUND',
      'organization entitlement row does not exist'
    );
  END IF;

  v_from := v_row;
  v_new_status := v_row.status;
  v_new_source := v_row.access_source;
  v_new_expires := v_row.expires_at;

  CASE p_action
    WHEN 'provision_pending' THEN
      IF v_row.status = 'pending' AND v_row.access_source = 'none' THEN
        v_idempotent := TRUE;
      ELSE
        RETURN public._entitlement_error(
          'REJECT',
          'provision_pending rejected for current state',
          jsonb_build_object(
            'status', v_row.status,
            'access_source', v_row.access_source
          )
        );
      END IF;

    WHEN 'pilot_admit' THEN
      IF v_row.access_source = 'pilot_free' THEN
        v_idempotent := TRUE;
      ELSIF v_row.access_source IN ('trial', 'paid') THEN
        RETURN public._entitlement_error(
          'REJECT',
          'pilot_admit rejected for trial/paid source'
        );
      ELSE
        -- Public signup must not bypass the switch via mutate(... pilot_admit ...).
        -- Administrative actors (platform_admin / system / bootstrap) remain allowed.
        IF p_actor_type = 'signup' AND NOT v_quota.public_signup_enabled THEN
          RETURN public._entitlement_error(
            'PUBLIC_SIGNUP_DISABLED',
            'public signup pilot admission is disabled'
          );
        END IF;

        -- Slot check uses locked quota + live recount excluding this org if needed.
        SELECT COUNT(*)::INTEGER
        INTO v_count
        FROM public.organization_entitlements
        WHERE access_source = 'pilot_free'
          AND organization_id IS DISTINCT FROM p_organization_id;

        IF v_count >= 2 THEN
          RETURN public._entitlement_error(
            'PILOT_QUOTA_EXHAUSTED',
            'pilot quota is full (maximum 2)'
          );
        END IF;

        v_new_source := 'pilot_free';
        -- Preserve suspension / expiry; only pending → active when not suspended/expired.
        IF v_row.status = 'pending' THEN
          v_new_status := 'active';
        ELSE
          v_new_status := v_row.status; -- suspended/active/expired preserved
        END IF;

        IF p_actor_user_id IS NOT NULL THEN
          v_row.granted_by_user_id := p_actor_user_id;
        END IF;
      END IF;

    WHEN 'grant_manual' THEN
      IF v_row.access_source = 'manual_grant'
         AND v_row.status IN ('active', 'suspended', 'expired') THEN
        -- Idempotent when already manual_grant for a non-pending row.
        IF v_row.status = 'pending' THEN
          NULL;
        ELSE
          v_idempotent := TRUE;
        END IF;
      END IF;

      IF NOT v_idempotent THEN
        v_new_source := 'manual_grant';
        IF v_row.status = 'pending' THEN
          v_new_status := 'active';
        ELSE
          v_new_status := v_row.status; -- suspended/active/expired preserved
        END IF;

        IF p_actor_user_id IS NOT NULL THEN
          v_row.granted_by_user_id := p_actor_user_id;
        END IF;
      END IF;

    WHEN 'revoke_pilot' THEN
      IF v_row.access_source IS DISTINCT FROM 'pilot_free' THEN
        RETURN public._entitlement_error(
          'REJECT',
          'revoke_pilot requires access_source = pilot_free'
        );
      END IF;

      v_new_source := 'none';
      IF v_row.status = 'active' THEN
        v_new_status := 'pending';
      ELSE
        v_new_status := v_row.status; -- suspended/expired preserved
      END IF;

    WHEN 'revoke_grant' THEN
      IF v_row.access_source NOT IN ('manual_grant', 'trial', 'paid') THEN
        RETURN public._entitlement_error(
          'REJECT',
          'revoke_grant requires manual_grant/trial/paid source'
        );
      END IF;

      v_new_source := 'none';
      IF v_row.status = 'active' THEN
        v_new_status := 'pending';
      ELSE
        v_new_status := v_row.status;
      END IF;

    WHEN 'suspend' THEN
      IF NULLIF(trim(COALESCE(p_reason, '')), '') IS NULL THEN
        RETURN public._entitlement_error(
          'REASON_REQUIRED',
          'suspend requires a non-empty reason'
        );
      END IF;

      IF v_row.status = 'suspended' THEN
        v_idempotent := TRUE;
      ELSE
        v_new_status := 'suspended';
        v_row.suspended_at := COALESCE(v_row.suspended_at, NOW());
        v_row.suspended_reason := left(trim(p_reason), 500);
      END IF;

    WHEN 'reactivate' THEN
      IF v_row.access_source = 'none' THEN
        RETURN public._entitlement_error(
          'REJECT',
          'reactivate rejected because access_source is none'
        );
      END IF;

      IF v_row.status = 'active' THEN
        RETURN public._entitlement_error(
          'REJECT',
          'reactivate rejected for active entitlement'
        );
      END IF;

      IF v_row.status NOT IN ('suspended', 'expired') THEN
        RETURN public._entitlement_error(
          'REJECT',
          'reactivate rejected for current status'
        );
      END IF;

      -- Optional expiry clear/extension via args when reactivating expired rows.
      IF p_clear_expires_at THEN
        v_new_expires := NULL;
      ELSIF p_expires_at IS NOT NULL THEN
        v_new_expires := p_expires_at;
      END IF;

      IF v_new_expires IS NOT NULL AND v_new_expires <= NOW() THEN
        RETURN public._entitlement_error(
          'REJECT',
          'reactivate rejected because entitlement is still expired'
        );
      END IF;

      v_new_status := 'active';
      v_row.reactivated_at := NOW();
      v_row.suspended_at := NULL;
      v_row.suspended_reason := NULL;

    WHEN 'set_expiry' THEN
      IF v_row.access_source = 'none' THEN
        RETURN public._entitlement_error(
          'REJECT',
          'set_expiry rejected because there is no valid access source'
        );
      END IF;

      IF p_clear_expires_at THEN
        v_new_expires := NULL;
      ELSE
        v_new_expires := p_expires_at; -- may be NULL meaning "set null" only with clear flag
        IF NOT p_clear_expires_at AND p_expires_at IS NULL THEN
          RETURN public._entitlement_error(
            'INVALID_INPUT',
            'set_expiry requires p_expires_at or p_clear_expires_at'
          );
        END IF;
      END IF;

    WHEN 'expire' THEN
      IF v_row.status = 'expired' THEN
        v_idempotent := TRUE;
      ELSIF v_row.status = 'pending' AND v_row.access_source = 'none' THEN
        -- no-op / remain denied
        v_idempotent := TRUE;
      ELSIF v_row.access_source = 'none' AND v_row.status = 'suspended' THEN
        -- no-op / remain denied
        v_idempotent := TRUE;
      ELSE
        v_new_status := 'expired';
      END IF;
  END CASE;

  IF p_notes IS NOT NULL THEN
    v_row.notes := left(p_notes, 2000);
  END IF;

  IF NOT v_idempotent THEN
    UPDATE public.organization_entitlements
    SET
      status = v_new_status,
      access_source = v_new_source,
      expires_at = v_new_expires,
      suspended_at = CASE
        WHEN v_new_status = 'suspended' THEN COALESCE(v_row.suspended_at, NOW())
        WHEN p_action = 'reactivate' THEN NULL
        ELSE suspended_at
      END,
      suspended_reason = CASE
        WHEN v_new_status = 'suspended' THEN COALESCE(
          NULLIF(v_row.suspended_reason, ''),
          left(trim(COALESCE(p_reason, '')), 500)
        )
        WHEN p_action = 'reactivate' THEN NULL
        ELSE suspended_reason
      END,
      reactivated_at = CASE
        WHEN p_action = 'reactivate' THEN NOW()
        ELSE reactivated_at
      END,
      granted_by_user_id = v_row.granted_by_user_id,
      notes = v_row.notes,
      updated_at = NOW()
    WHERE organization_id = p_organization_id
    RETURNING * INTO v_row;
  END IF;

  IF v_pilot_ops THEN
    v_count := public._reconcile_pilot_quota();
  END IF;

  IF v_idempotent THEN
    v_event_id := public._insert_entitlement_event(
      p_organization_id,
      p_actor_type,
      p_actor_user_id,
      p_action,
      v_from.status,
      v_from.status,
      v_from.access_source,
      v_from.access_source,
      v_from.expires_at,
      v_from.expires_at,
      COALESCE(p_reason, 'idempotent'),
      COALESCE(p_metadata, '{}'::jsonb) || jsonb_build_object('idempotent', true)
    );
  ELSE
    v_event_id := public._insert_entitlement_event(
      p_organization_id,
      p_actor_type,
      p_actor_user_id,
      p_action,
      v_from.status,
      v_row.status,
      v_from.access_source,
      v_row.access_source,
      v_from.expires_at,
      v_row.expires_at,
      p_reason,
      COALESCE(p_metadata, '{}'::jsonb)
    );
  END IF;

  RETURN public._entitlement_success(
    p_organization_id,
    p_action,
    v_row.status,
    v_row.access_source,
    v_row.expires_at,
    v_org_deleted_at,
    v_idempotent,
    v_event_id,
    CASE
      WHEN v_pilot_ops THEN jsonb_build_object('admitted_count', v_count)
      ELSE '{}'::jsonb
    END
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. try_admit_pilot_organization
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.try_admit_pilot_organization(
  p_organization_id UUID,
  p_actor_type TEXT DEFAULT 'signup',
  p_actor_user_id UUID DEFAULT NULL,
  p_metadata JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_quota public.organization_entitlement_pilot_quota%ROWTYPE;
  v_org_deleted_at TIMESTAMPTZ;
  v_row public.organization_entitlements%ROWTYPE;
  v_result JSONB;
BEGIN
  IF p_organization_id IS NULL THEN
    RETURN public._entitlement_error('INVALID_INPUT', 'organization_id is required');
  END IF;

  -- Lock order: quota → organization → entitlement (matches finalize).
  v_quota := public._lock_pilot_quota();

  SELECT deleted_at
  INTO v_org_deleted_at
  FROM public.organizations
  WHERE id = p_organization_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN public._entitlement_error('ORG_NOT_FOUND', 'organization not found');
  END IF;

  IF v_org_deleted_at IS NOT NULL THEN
    RETURN public._entitlement_error(
      'ORG_DELETED',
      'pilot admission rejected because the organization is soft-deleted'
    );
  END IF;

  SELECT *
  INTO v_row
  FROM public.organization_entitlements
  WHERE organization_id = p_organization_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN public._entitlement_error(
      'ENTITLEMENT_NOT_FOUND',
      'organization entitlement row does not exist'
    );
  END IF;

  IF v_row.access_source = 'pilot_free' THEN
    -- Idempotent re-admit remains safe even when public signup is disabled.
    -- mutate will lock quota again (already held in this TX — nested OK).
    RETURN public.mutate_organization_entitlement(
      p_organization_id,
      'pilot_admit',
      COALESCE(p_actor_type, 'signup'),
      p_actor_user_id,
      NULL,
      NULL,
      FALSE,
      NULL,
      COALESCE(p_metadata, '{}'::jsonb)
    );
  END IF;

  -- Switch check under the same quota lock as admission (prevents races with
  -- set_public_signup_enabled). Applies only to new admissions.
  IF NOT v_quota.public_signup_enabled THEN
    RETURN public._entitlement_error(
      'PUBLIC_SIGNUP_DISABLED',
      'public signup pilot admission is disabled'
    );
  END IF;

  IF v_quota.admitted_count >= 2 THEN
    -- Recheck from source of truth under lock.
    IF (
      SELECT COUNT(*) FROM public.organization_entitlements
      WHERE access_source = 'pilot_free'
    ) >= 2 THEN
      RETURN public._entitlement_error(
        'PILOT_QUOTA_EXHAUSTED',
        'pilot quota is full (maximum 2)'
      );
    END IF;
  END IF;

  v_result := public.mutate_organization_entitlement(
    p_organization_id,
    'pilot_admit',
    COALESCE(p_actor_type, 'signup'),
    p_actor_user_id,
    NULL,
    NULL,
    FALSE,
    NULL,
    COALESCE(p_metadata, '{}'::jsonb)
  );

  RETURN v_result;
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. set_public_signup_enabled
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.set_public_signup_enabled(
  p_enabled BOOLEAN,
  p_actor_user_id UUID DEFAULT NULL,
  p_reason TEXT DEFAULT NULL,
  p_metadata JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_quota public.organization_entitlement_pilot_quota%ROWTYPE;
  v_count INTEGER;
  v_event_id UUID;
BEGIN
  IF p_enabled IS NULL THEN
    RETURN public._entitlement_error('INVALID_INPUT', 'p_enabled is required');
  END IF;

  v_quota := public._lock_pilot_quota();
  v_count := public._reconcile_pilot_quota();

  IF p_enabled IS TRUE AND v_count >= 2 THEN
    RETURN public._entitlement_error(
      'REJECT',
      'cannot enable public signup while pilot quota is full'
    );
  END IF;

  IF v_quota.public_signup_enabled IS NOT DISTINCT FROM p_enabled THEN
    v_event_id := public._insert_entitlement_event(
      '00000000-0000-0000-0000-000000000000'::uuid,
      'platform_admin',
      p_actor_user_id,
      'set_public_signup_enabled',
      NULL,
      NULL,
      NULL,
      NULL,
      NULL,
      NULL,
      COALESCE(p_reason, 'idempotent'),
      COALESCE(p_metadata, '{}'::jsonb) || jsonb_build_object(
        'idempotent', true,
        'public_signup_enabled', p_enabled,
        'admitted_count', v_count
      )
    );

    RETURN jsonb_build_object(
      'ok', true,
      'public_signup_enabled', p_enabled,
      'admitted_count', v_count,
      'idempotent', true,
      'event_id', v_event_id
    );
  END IF;

  UPDATE public.organization_entitlement_pilot_quota
  SET
    public_signup_enabled = p_enabled,
    updated_at = NOW()
  WHERE id = 1
  RETURNING * INTO v_quota;

  v_event_id := public._insert_entitlement_event(
    '00000000-0000-0000-0000-000000000000'::uuid,
    'platform_admin',
    p_actor_user_id,
    'set_public_signup_enabled',
    NULL,
    NULL,
    NULL,
    NULL,
    NULL,
    NULL,
    p_reason,
    COALESCE(p_metadata, '{}'::jsonb) || jsonb_build_object(
      'public_signup_enabled', p_enabled,
      'admitted_count', v_count
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'public_signup_enabled', v_quota.public_signup_enabled,
    'admitted_count', v_count,
    'idempotent', false,
    'event_id', v_event_id
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 8. finalize_signup_quota_loser
--    Soft-delete org + ban auth user. Never used for transient failures.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.finalize_signup_quota_loser(
  p_organization_id UUID,
  p_user_id UUID,
  p_metadata JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_quota public.organization_entitlement_pilot_quota%ROWTYPE;
  v_org public.organizations%ROWTYPE;
  v_ent public.organization_entitlements%ROWTYPE;
  v_has_entitlement BOOLEAN := FALSE;
  v_already_deleted BOOLEAN := FALSE;
  v_already_banned BOOLEAN := FALSE;
  v_is_owner BOOLEAN := FALSE;
  v_event_id UUID;
BEGIN
  IF p_organization_id IS NULL OR p_user_id IS NULL THEN
    RETURN public._entitlement_error(
      'INVALID_INPUT',
      'organization_id and user_id are required'
    );
  END IF;

  -- ---- Lock + validation phase (no mutations yet) ----
  -- Lock order matches pilot admission: quota → organization → entitlement.
  v_quota := public._lock_pilot_quota();

  SELECT *
  INTO v_org
  FROM public.organizations
  WHERE id = p_organization_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN public._entitlement_error('ORG_NOT_FOUND', 'organization not found');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = p_user_id) THEN
    RETURN public._entitlement_error('USER_NOT_FOUND', 'auth user not found');
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.organization_members m
    WHERE m.organization_id = p_organization_id
      AND m.user_id = p_user_id
      AND m.role = 'owner'
  ) INTO v_is_owner;

  IF NOT v_is_owner THEN
    RETURN public._entitlement_error(
      'OWNERSHIP_MISMATCH',
      'user is not the owner of the organization'
    );
  END IF;

  SELECT *
  INTO v_ent
  FROM public.organization_entitlements
  WHERE organization_id = p_organization_id
  FOR UPDATE;

  v_has_entitlement := FOUND;

  -- Never allow cleanup of an admitted pilot organization.
  IF v_has_entitlement AND v_ent.access_source = 'pilot_free' THEN
    RETURN public._entitlement_error(
      'REJECT',
      'cannot finalize quota loser for an admitted pilot organization'
    );
  END IF;

  -- v_quota remains locked for the remainder of this transaction (FOR UPDATE).
  IF v_quota.id IS DISTINCT FROM 1 THEN
    RETURN public._entitlement_error('REJECT', 'pilot quota singleton invariant broken');
  END IF;

  v_already_deleted := v_org.deleted_at IS NOT NULL;
  v_already_banned := EXISTS (
    SELECT 1
    FROM auth.users
    WHERE id = p_user_id
      AND banned_until IS NOT NULL
      AND banned_until > NOW()
  );

  -- ---- Mutation phase (same transaction) ----

  IF NOT v_already_deleted THEN
    UPDATE public.organizations
    SET deleted_at = NOW(), updated_at = NOW()
    WHERE id = p_organization_id;
  END IF;

  IF NOT v_already_banned THEN
    UPDATE auth.users
    SET banned_until = 'infinity'::timestamptz
    WHERE id = p_user_id;
  END IF;

  v_event_id := public._insert_entitlement_event(
    p_organization_id,
    'signup',
    p_user_id,
    'signup_race_loser_cleanup',
    CASE WHEN v_has_entitlement THEN v_ent.status ELSE NULL END,
    CASE WHEN v_has_entitlement THEN v_ent.status ELSE NULL END,
    CASE WHEN v_has_entitlement THEN v_ent.access_source ELSE NULL END,
    CASE WHEN v_has_entitlement THEN v_ent.access_source ELSE NULL END,
    CASE WHEN v_has_entitlement THEN v_ent.expires_at ELSE NULL END,
    CASE WHEN v_has_entitlement THEN v_ent.expires_at ELSE NULL END,
    'pilot quota exhaustion race loser',
    COALESCE(p_metadata, '{}'::jsonb) || jsonb_build_object(
      'user_id', p_user_id,
      'org_already_deleted', v_already_deleted,
      'user_already_banned', v_already_banned
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'organization_id', p_organization_id,
    'user_id', p_user_id,
    'org_soft_deleted', true,
    'user_banned', true,
    'idempotent', v_already_deleted AND v_already_banned,
    'event_id', v_event_id
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 9. provision_organization_as_admin
--    Creates org + owner membership + manual_grant entitlement.
--    Never re-opens public signup.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.provision_organization_as_admin(
  p_name TEXT,
  p_slug TEXT,
  p_owner_user_id UUID,
  p_actor_user_id UUID DEFAULT NULL,
  p_notes TEXT DEFAULT NULL,
  p_expires_at TIMESTAMPTZ DEFAULT NULL,
  p_metadata JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org_id UUID;
  v_event_id UUID;
  v_quota public.organization_entitlement_pilot_quota%ROWTYPE;
BEGIN
  IF p_name IS NULL OR char_length(trim(p_name)) < 1 OR char_length(trim(p_name)) > 255 THEN
    RETURN public._entitlement_error('INVALID_INPUT', 'invalid organization name');
  END IF;

  IF p_slug IS NULL OR p_slug !~ '^[a-z0-9-]+$'
     OR char_length(p_slug) < 2 OR char_length(p_slug) > 63 THEN
    RETURN public._entitlement_error('INVALID_INPUT', 'invalid organization slug');
  END IF;

  IF p_owner_user_id IS NULL THEN
    RETURN public._entitlement_error('INVALID_INPUT', 'owner_user_id is required');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = p_owner_user_id) THEN
    RETURN public._entitlement_error('USER_NOT_FOUND', 'owner auth user not found');
  END IF;

  -- Lock quota so signup flag cannot race with this provision path.
  v_quota := public._lock_pilot_quota();

  INSERT INTO public.organizations (name, slug)
  VALUES (trim(p_name), p_slug)
  RETURNING id INTO v_org_id;

  INSERT INTO public.organization_members (
    organization_id,
    user_id,
    role,
    invited_by
  )
  VALUES (
    v_org_id,
    p_owner_user_id,
    'owner',
    p_actor_user_id
  );

  INSERT INTO public.organization_entitlements (
    organization_id,
    status,
    access_source,
    expires_at,
    granted_by_user_id,
    notes
  )
  VALUES (
    v_org_id,
    'active',
    'manual_grant',
    p_expires_at,
    p_actor_user_id,
    CASE
      WHEN p_notes IS NULL THEN NULL
      ELSE left(p_notes, 2000)
    END
  );

  -- Explicitly do not enable public signup.
  PERFORM public._reconcile_pilot_quota();

  v_event_id := public._insert_entitlement_event(
    v_org_id,
    'platform_admin',
    p_actor_user_id,
    'provision_organization_as_admin',
    NULL,
    'active',
    NULL,
    'manual_grant',
    NULL,
    p_expires_at,
    NULL,
    COALESCE(p_metadata, '{}'::jsonb) || jsonb_build_object(
      'owner_user_id', p_owner_user_id,
      'public_signup_enabled', v_quota.public_signup_enabled
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'organization_id', v_org_id,
    'status', 'active',
    'access_source', 'manual_grant',
    'expires_at', p_expires_at,
    'access_still_denied', public._entitlement_access_still_denied(
      'active',
      'manual_grant',
      p_expires_at,
      NULL
    ),
    'event_id', v_event_id,
    'public_signup_enabled', (
      SELECT public_signup_enabled
      FROM public.organization_entitlement_pilot_quota
      WHERE id = 1
    )
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 10. RPC EXECUTE PRIVILEGES
--     PostgreSQL grants EXECUTE to PUBLIC by default — revoke broadly first.
-- ---------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.deny_append_only_mutation() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.deny_append_only_mutation() FROM anon;
REVOKE ALL ON FUNCTION public.deny_append_only_mutation() FROM authenticated;

REVOKE ALL ON FUNCTION public._entitlement_access_still_denied(TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC;
REVOKE ALL ON FUNCTION public._entitlement_access_still_denied(TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ) FROM anon;
REVOKE ALL ON FUNCTION public._entitlement_access_still_denied(TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ) FROM authenticated;
REVOKE ALL ON FUNCTION public._entitlement_access_still_denied(TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ) FROM service_role;

REVOKE ALL ON FUNCTION public._entitlement_error(TEXT, TEXT, JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION public._entitlement_error(TEXT, TEXT, JSONB) FROM anon;
REVOKE ALL ON FUNCTION public._entitlement_error(TEXT, TEXT, JSONB) FROM authenticated;
REVOKE ALL ON FUNCTION public._entitlement_error(TEXT, TEXT, JSONB) FROM service_role;

REVOKE ALL ON FUNCTION public._entitlement_success(UUID, TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, BOOLEAN, UUID, JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION public._entitlement_success(UUID, TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, BOOLEAN, UUID, JSONB) FROM anon;
REVOKE ALL ON FUNCTION public._entitlement_success(UUID, TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, BOOLEAN, UUID, JSONB) FROM authenticated;
REVOKE ALL ON FUNCTION public._entitlement_success(UUID, TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, BOOLEAN, UUID, JSONB) FROM service_role;

REVOKE ALL ON FUNCTION public._lock_pilot_quota() FROM PUBLIC;
REVOKE ALL ON FUNCTION public._lock_pilot_quota() FROM anon;
REVOKE ALL ON FUNCTION public._lock_pilot_quota() FROM authenticated;
REVOKE ALL ON FUNCTION public._lock_pilot_quota() FROM service_role;

REVOKE ALL ON FUNCTION public._reconcile_pilot_quota() FROM PUBLIC;
REVOKE ALL ON FUNCTION public._reconcile_pilot_quota() FROM anon;
REVOKE ALL ON FUNCTION public._reconcile_pilot_quota() FROM authenticated;
REVOKE ALL ON FUNCTION public._reconcile_pilot_quota() FROM service_role;

REVOKE ALL ON FUNCTION public._insert_entitlement_event(UUID, TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION public._insert_entitlement_event(UUID, TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, JSONB) FROM anon;
REVOKE ALL ON FUNCTION public._insert_entitlement_event(UUID, TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, JSONB) FROM authenticated;
REVOKE ALL ON FUNCTION public._insert_entitlement_event(UUID, TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, JSONB) FROM service_role;

REVOKE ALL ON FUNCTION public.mutate_organization_entitlement(UUID, TEXT, TEXT, UUID, TEXT, TIMESTAMPTZ, BOOLEAN, TEXT, JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.mutate_organization_entitlement(UUID, TEXT, TEXT, UUID, TEXT, TIMESTAMPTZ, BOOLEAN, TEXT, JSONB) FROM anon;
REVOKE ALL ON FUNCTION public.mutate_organization_entitlement(UUID, TEXT, TEXT, UUID, TEXT, TIMESTAMPTZ, BOOLEAN, TEXT, JSONB) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.mutate_organization_entitlement(UUID, TEXT, TEXT, UUID, TEXT, TIMESTAMPTZ, BOOLEAN, TEXT, JSONB) TO service_role;

REVOKE ALL ON FUNCTION public.try_admit_pilot_organization(UUID, TEXT, UUID, JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.try_admit_pilot_organization(UUID, TEXT, UUID, JSONB) FROM anon;
REVOKE ALL ON FUNCTION public.try_admit_pilot_organization(UUID, TEXT, UUID, JSONB) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.try_admit_pilot_organization(UUID, TEXT, UUID, JSONB) TO service_role;

REVOKE ALL ON FUNCTION public.set_public_signup_enabled(BOOLEAN, UUID, TEXT, JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.set_public_signup_enabled(BOOLEAN, UUID, TEXT, JSONB) FROM anon;
REVOKE ALL ON FUNCTION public.set_public_signup_enabled(BOOLEAN, UUID, TEXT, JSONB) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.set_public_signup_enabled(BOOLEAN, UUID, TEXT, JSONB) TO service_role;

REVOKE ALL ON FUNCTION public.finalize_signup_quota_loser(UUID, UUID, JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.finalize_signup_quota_loser(UUID, UUID, JSONB) FROM anon;
REVOKE ALL ON FUNCTION public.finalize_signup_quota_loser(UUID, UUID, JSONB) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_signup_quota_loser(UUID, UUID, JSONB) TO service_role;

REVOKE ALL ON FUNCTION public.provision_organization_as_admin(TEXT, TEXT, UUID, UUID, TEXT, TIMESTAMPTZ, JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.provision_organization_as_admin(TEXT, TEXT, UUID, UUID, TEXT, TIMESTAMPTZ, JSONB) FROM anon;
REVOKE ALL ON FUNCTION public.provision_organization_as_admin(TEXT, TEXT, UUID, UUID, TEXT, TIMESTAMPTZ, JSONB) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.provision_organization_as_admin(TEXT, TEXT, UUID, UUID, TEXT, TIMESTAMPTZ, JSONB) TO service_role;

-- ---------------------------------------------------------------------------
-- 11. BACKFILL existing organizations → active + manual_grant
-- ---------------------------------------------------------------------------

WITH inserted AS (
  INSERT INTO public.organization_entitlements (
    organization_id,
    status,
    access_source,
    notes
  )
  SELECT
    o.id,
    'active',
    'manual_grant',
    'backfill_active from existing organization'
  FROM public.organizations o
  WHERE o.deleted_at IS NULL
    AND NOT EXISTS (
      SELECT 1
      FROM public.organization_entitlements e
      WHERE e.organization_id = o.id
    )
  RETURNING organization_id, status, access_source, expires_at
)
INSERT INTO public.organization_entitlement_events (
  organization_id,
  actor_type,
  actor_user_id,
  action,
  from_status,
  to_status,
  from_access_source,
  to_access_source,
  from_expires_at,
  to_expires_at,
  reason,
  metadata
)
SELECT
  i.organization_id,
  'system',
  NULL,
  'backfill_active',
  NULL,
  i.status,
  NULL,
  i.access_source,
  NULL,
  i.expires_at,
  'PR1 entitlement backfill',
  jsonb_build_object('migration', '20261202134220_organization_entitlements')
FROM inserted i;

-- Reconcile admitted_count from ground truth after backfill (expects 0 pilots).
UPDATE public.organization_entitlement_pilot_quota q
SET
  admitted_count = sub.cnt,
  public_signup_enabled = CASE
    WHEN sub.cnt >= 2 THEN FALSE
    ELSE q.public_signup_enabled
  END,
  updated_at = NOW()
FROM (
  SELECT COUNT(*)::INTEGER AS cnt
  FROM public.organization_entitlements
  WHERE access_source = 'pilot_free'
) sub
WHERE q.id = 1;
