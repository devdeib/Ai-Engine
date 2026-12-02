-- =============================================================================
-- Migration: Free access — remove organization pilot quota cap
-- Created:   2026-12-02
-- Version:   20261202144205
-- Depends-on: 20261202134220_organization_entitlements.sql
--
-- PRODUCT RULES (testing / validation phase)
-- ------------------------------------------
-- * ZEUS is free: no organization-count limit.
-- * Public registration remains under the owner's manual switch
--   (organization_entitlement_pilot_quota.public_signup_enabled + app env).
--   This migration preserves the existing switch value; it does not reopen
--   registration if the owner previously disabled it.
-- * Every new organization receives active free access automatically.
-- * Existing organizations retain access.
-- * No subscriptions, payments, trials, or automatic expiration enforcement.
-- * Manual per-organization suspend / reactivate remains available.
--
-- SAFETY
-- ------
-- Forward-only. Does not rewrite 20261202134220. Does not delete audit rows.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Access helper: ignore expires_at (no automatic expiration enforcement)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public._entitlement_access_still_denied(
  p_status TEXT,
  p_access_source TEXT,
  p_expires_at TIMESTAMPTZ,
  p_org_deleted_at TIMESTAMPTZ
)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT
    p_org_deleted_at IS NOT NULL
    OR p_status IS DISTINCT FROM 'active'
    OR p_access_source IS NULL
    OR p_access_source NOT IN ('pilot_free', 'manual_grant', 'trial', 'paid');
$$;

-- ---------------------------------------------------------------------------
-- 2. Quota reconcile becomes a no-cap lock companion (no max-2, no auto-disable)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public._reconcile_pilot_quota()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Caller must already hold FOR UPDATE on the registration singleton.
  -- Organization-count caps are intentionally removed.
  UPDATE public.organization_entitlement_pilot_quota
  SET updated_at = NOW()
  WHERE id = 1;

  RETURN 0;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. set_public_signup_enabled — manual switch only (no quota gate)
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
  v_event_id UUID;
BEGIN
  IF p_enabled IS NULL THEN
    RETURN public._entitlement_error('INVALID_INPUT', 'p_enabled is required');
  END IF;

  v_quota := public._lock_pilot_quota();
  PERFORM public._reconcile_pilot_quota();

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
        'public_signup_enabled', p_enabled
      )
    );

    RETURN jsonb_build_object(
      'ok', true,
      'public_signup_enabled', p_enabled,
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
      'public_signup_enabled', p_enabled
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'public_signup_enabled', v_quota.public_signup_enabled,
    'idempotent', false,
    'event_id', v_event_id
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. mutate_organization_entitlement — no org-count cap; expire disabled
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
  v_reg_ops BOOLEAN;
  v_event_id UUID;
  v_idempotent BOOLEAN := FALSE;
  v_new_status TEXT;
  v_new_source TEXT;
  v_new_expires TIMESTAMPTZ;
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

  -- Automatic expiration is disabled during the free-access phase.
  IF p_action IN ('expire', 'set_expiry') THEN
    RETURN public._entitlement_error(
      'EXPIRATION_DISABLED',
      'automatic expiration is disabled; ZEUS access does not expire in the free phase'
    );
  END IF;

  v_reg_ops := p_action IN (
    'pilot_admit',
    'revoke_pilot',
    'grant_manual',
    'revoke_grant'
  );

  IF v_reg_ops THEN
    -- Lock order: registration singleton → organization → entitlement
    v_quota := public._lock_pilot_quota();

    SELECT deleted_at
    INTO v_org_deleted_at
    FROM public.organizations
    WHERE id = p_organization_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RETURN public._entitlement_error('ORG_NOT_FOUND', 'organization not found');
    END IF;

    IF p_action IN ('pilot_admit', 'grant_manual') AND v_org_deleted_at IS NOT NULL THEN
      RETURN public._entitlement_error(
        'ORG_DELETED',
        'access grant rejected because the organization is soft-deleted'
      );
    END IF;
  ELSE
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

    -- Free-access bootstrap: grant_manual / pilot_admit may create the row.
    IF p_action IN ('grant_manual', 'pilot_admit') THEN
      IF p_actor_type = 'signup' AND NOT v_quota.public_signup_enabled THEN
        RETURN public._entitlement_error(
          'PUBLIC_SIGNUP_DISABLED',
          'public signup is disabled'
        );
      END IF;

      INSERT INTO public.organization_entitlements (
        organization_id,
        status,
        access_source,
        granted_by_user_id,
        notes
      )
      VALUES (
        p_organization_id,
        'active',
        CASE WHEN p_action = 'pilot_admit' THEN 'pilot_free' ELSE 'manual_grant' END,
        p_actor_user_id,
        CASE WHEN p_notes IS NULL THEN NULL ELSE left(p_notes, 2000) END
      )
      RETURNING * INTO v_row;

      v_event_id := public._insert_entitlement_event(
        p_organization_id,
        p_actor_type,
        p_actor_user_id,
        p_action,
        NULL,
        v_row.status,
        NULL,
        v_row.access_source,
        NULL,
        NULL,
        p_reason,
        COALESCE(p_metadata, '{}'::jsonb) || jsonb_build_object('created', true)
      );

      PERFORM public._reconcile_pilot_quota();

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
  v_new_expires := NULL; -- free phase: never retain expiry

  CASE p_action
    WHEN 'provision_pending' THEN
      IF v_row.status = 'pending' AND v_row.access_source = 'none' THEN
        v_idempotent := TRUE;
      ELSE
        RETURN public._entitlement_error(
          'REJECT',
          'provision_pending rejected for current state'
        );
      END IF;

    WHEN 'pilot_admit' THEN
      -- Idempotent only when already admitted and not needing reactivation from expired.
      IF v_row.access_source = 'pilot_free' AND v_row.status IN ('active', 'suspended') THEN
        v_idempotent := TRUE;
      END IF;

      IF NOT v_idempotent THEN
        IF p_actor_type = 'signup' AND NOT v_quota.public_signup_enabled THEN
          RETURN public._entitlement_error(
            'PUBLIC_SIGNUP_DISABLED',
            'public signup is disabled'
          );
        END IF;

        -- No organization-count cap.
        v_new_source := 'pilot_free';
        IF v_row.status = 'pending' OR v_row.status = 'expired' THEN
          v_new_status := 'active';
        ELSE
          v_new_status := v_row.status; -- preserve suspended
        END IF;
        IF p_actor_user_id IS NOT NULL THEN
          v_row.granted_by_user_id := p_actor_user_id;
        END IF;
      END IF;

    WHEN 'grant_manual' THEN
      IF v_row.access_source = 'manual_grant'
         AND v_row.status IN ('active', 'suspended') THEN
        v_idempotent := TRUE;
      END IF;

      IF NOT v_idempotent THEN
        IF p_actor_type = 'signup' AND NOT v_quota.public_signup_enabled THEN
          RETURN public._entitlement_error(
            'PUBLIC_SIGNUP_DISABLED',
            'public signup is disabled'
          );
        END IF;

        v_new_source := 'manual_grant';
        IF v_row.status = 'pending' OR v_row.status = 'expired' THEN
          v_new_status := 'active';
        ELSE
          v_new_status := v_row.status; -- preserve suspended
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
        v_new_status := v_row.status;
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
      v_new_status := 'active';
      v_new_expires := NULL;
      v_row.reactivated_at := NOW();
      v_row.suspended_at := NULL;
      v_row.suspended_reason := NULL;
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

  IF v_reg_ops THEN
    PERFORM public._reconcile_pilot_quota();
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
    v_event_id
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. try_admit_pilot_organization → unlimited free grant (manual_grant)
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
BEGIN
  IF p_organization_id IS NULL THEN
    RETURN public._entitlement_error('INVALID_INPUT', 'organization_id is required');
  END IF;

  -- Lock order: registration singleton → organization → entitlement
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
      'free access grant rejected because the organization is soft-deleted'
    );
  END IF;

  SELECT *
  INTO v_row
  FROM public.organization_entitlements
  WHERE organization_id = p_organization_id
  FOR UPDATE;

  IF FOUND AND v_row.access_source IN ('manual_grant', 'pilot_free', 'trial', 'paid')
     AND v_row.status IN ('active', 'suspended') THEN
    -- Idempotent: already has an access source (suspended preserved).
    RETURN public.mutate_organization_entitlement(
      p_organization_id,
      'grant_manual',
      COALESCE(p_actor_type, 'signup'),
      p_actor_user_id,
      NULL,
      NULL,
      TRUE,
      NULL,
      COALESCE(p_metadata, '{}'::jsonb) || jsonb_build_object('free_access', true)
    );
  END IF;

  IF NOT v_quota.public_signup_enabled THEN
    RETURN public._entitlement_error(
      'PUBLIC_SIGNUP_DISABLED',
      'public signup is disabled'
    );
  END IF;

  -- Unlimited free access for every organization.
  RETURN public.mutate_organization_entitlement(
    p_organization_id,
    'grant_manual',
    COALESCE(p_actor_type, 'signup'),
    p_actor_user_id,
    NULL,
    NULL,
    TRUE,
    NULL,
    COALESCE(p_metadata, '{}'::jsonb) || jsonb_build_object('free_access', true)
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. finalize_signup_quota_loser — disabled (no quota losers in free phase)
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
BEGIN
  -- Soft-delete / ban cleanup was only for pilot quota race losers.
  -- With no organization-count cap this path must never mutate data.
  RETURN public._entitlement_error(
    'QUOTA_DISABLED',
    'organization quota is disabled; signup quota-loser cleanup is not applicable',
    COALESCE(p_metadata, '{}'::jsonb) || jsonb_build_object(
      'organization_id', p_organization_id,
      'user_id', p_user_id,
      'free_access', true
    )
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. provision_organization_as_admin — ignore expiry; always free active grant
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

  -- Lock registration singleton so public_signup_enabled cannot race.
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

  -- Free phase: always active + manual_grant; never set expires_at.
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
    NULL,
    p_actor_user_id,
    CASE
      WHEN p_notes IS NULL THEN NULL
      ELSE left(p_notes, 2000)
    END
  );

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
    NULL,
    NULL,
    COALESCE(p_metadata, '{}'::jsonb) || jsonb_build_object(
      'owner_user_id', p_owner_user_id,
      'public_signup_enabled', v_quota.public_signup_enabled,
      'free_access', true,
      'expires_at_ignored', p_expires_at IS NOT NULL
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'organization_id', v_org_id,
    'status', 'active',
    'access_source', 'manual_grant',
    'expires_at', NULL,
    'access_still_denied', public._entitlement_access_still_denied(
      'active',
      'manual_grant',
      NULL,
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
-- 8. handle_new_user — auto-grant active free access on org create
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  org_id              UUID;
  base_slug           TEXT;
  final_slug          TEXT;
  counter             INT := 0;
  display             TEXT;
  company             TEXT;
  meta_industry       TEXT;
  meta_country        TEXT;
  meta_city           TEXT;
  meta_website        TEXT;
  meta_description    TEXT;
  meta_offering       TEXT;
  meta_target         TEXT;
  has_sales_seed      BOOLEAN;
BEGIN
  display := COALESCE(
    NULLIF(trim(NEW.raw_user_meta_data->>'full_name'), ''),
    split_part(NEW.email, '@', 1)
  );
  IF char_length(display) < 1 THEN
    display := 'User';
  END IF;
  IF char_length(display) > 255 THEN
    display := left(display, 255);
  END IF;

  INSERT INTO public.profiles (id, display_name)
  VALUES (NEW.id, display);

  company := NULLIF(trim(NEW.raw_user_meta_data->>'company_name'), '');
  IF company IS NULL THEN
    company := display || '''s Organization';
  END IF;
  IF char_length(company) > 255 THEN
    company := left(company, 255);
  END IF;

  meta_industry := NULLIF(trim(NEW.raw_user_meta_data->>'industry'), '');
  meta_country := NULLIF(trim(NEW.raw_user_meta_data->>'country'), '');
  meta_city := NULLIF(trim(NEW.raw_user_meta_data->>'city'), '');
  meta_website := NULLIF(trim(NEW.raw_user_meta_data->>'website'), '');
  meta_description := NULLIF(trim(NEW.raw_user_meta_data->>'business_description'), '');
  meta_offering := NULLIF(trim(NEW.raw_user_meta_data->>'offering_summary'), '');
  meta_target := NULLIF(trim(NEW.raw_user_meta_data->>'target_customers'), '');

  IF meta_industry IS NOT NULL AND char_length(meta_industry) > 100 THEN
    meta_industry := left(meta_industry, 100);
  END IF;
  IF meta_country IS NOT NULL AND char_length(meta_country) > 100 THEN
    meta_country := left(meta_country, 100);
  END IF;
  IF meta_city IS NOT NULL AND char_length(meta_city) > 100 THEN
    meta_city := left(meta_city, 100);
  END IF;
  IF meta_website IS NOT NULL AND char_length(meta_website) > 2048 THEN
    meta_website := left(meta_website, 2048);
  END IF;
  IF meta_description IS NOT NULL AND char_length(meta_description) > 2000 THEN
    meta_description := left(meta_description, 2000);
  END IF;
  IF meta_offering IS NOT NULL AND char_length(meta_offering) > 2000 THEN
    meta_offering := left(meta_offering, 2000);
  END IF;
  IF meta_target IS NOT NULL AND char_length(meta_target) > 1000 THEN
    meta_target := left(meta_target, 1000);
  END IF;

  base_slug := lower(regexp_replace(company, '[^a-zA-Z0-9]', '-', 'g'));
  base_slug := regexp_replace(base_slug, '-+', '-', 'g');
  base_slug := trim(BOTH '-' FROM base_slug);
  IF char_length(base_slug) < 2 THEN
    base_slug := 'org-' || substr(gen_random_uuid()::text, 1, 8);
  END IF;
  base_slug := substr(base_slug, 1, 55);

  final_slug := base_slug;
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM public.organizations WHERE slug = final_slug AND deleted_at IS NULL
    ) THEN
      EXIT;
    END IF;
    counter := counter + 1;
    final_slug := base_slug || '-' || counter;
  END LOOP;

  INSERT INTO public.organizations (
    name,
    slug,
    industry,
    country,
    city,
    website,
    description
  )
  VALUES (
    company,
    final_slug,
    meta_industry,
    meta_country,
    meta_city,
    meta_website,
    meta_description
  )
  RETURNING id INTO org_id;

  INSERT INTO public.organization_members (organization_id, user_id, role)
  VALUES (org_id, NEW.id, 'owner');

  -- Free-phase entitlement: every new organization is active immediately.
  INSERT INTO public.organization_entitlements (
    organization_id,
    status,
    access_source,
    notes
  )
  VALUES (
    org_id,
    'active',
    'manual_grant',
    'auto free access on signup'
  );

  INSERT INTO public.organization_entitlement_events (
    organization_id,
    actor_type,
    actor_user_id,
    action,
    from_status,
    to_status,
    from_access_source,
    to_access_source,
    reason,
    metadata
  )
  VALUES (
    org_id,
    'signup',
    NEW.id,
    'grant_manual',
    NULL,
    'active',
    NULL,
    'manual_grant',
    'auto free access on signup',
    jsonb_build_object(
      'free_access', true,
      'source', 'handle_new_user'
    )
  );

  has_sales_seed := meta_offering IS NOT NULL OR meta_target IS NOT NULL;
  IF has_sales_seed THEN
    INSERT INTO public.organization_sales_profiles (
      organization_id,
      offering_summary,
      target_customers
    )
    VALUES (
      org_id,
      meta_offering,
      meta_target
    );
  END IF;

  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- 9. Data normalization (retain access; drop cap; clear expiry)
-- ---------------------------------------------------------------------------
-- End state for every non-deleted organization:
--   * status = 'suspended' if administratively suspended, else 'active'
--   * access_source = 'manual_grant'
--   * expires_at = NULL
-- Suspension timestamps/reasons are preserved. Soft-deleted orgs are ignored.
-- Idempotent: safe to re-run from the SQL suite inside a rolled-back TX.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public._apply_free_access_normalization()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_backfill INTEGER := 0;
  v_updated INTEGER := 0;
BEGIN
  -- Backfill missing entitlement rows (active free access) + audit.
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
      'free-access backfill (no organization cap)'
    FROM public.organizations o
    WHERE o.deleted_at IS NULL
      AND NOT EXISTS (
        SELECT 1
        FROM public.organization_entitlements e
        WHERE e.organization_id = o.id
      )
    RETURNING organization_id, status, access_source
  ),
  audited AS (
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
      'free_access_backfill',
      NULL,
      i.status,
      NULL,
      i.access_source,
      NULL,
      NULL,
      'free-access backfill (no organization cap)',
      jsonb_build_object(
        'migration',
        '20261202150000_free_access_no_organization_cap'
      )
    FROM inserted i
    RETURNING organization_id
  )
  SELECT COUNT(*)::INTEGER INTO v_backfill FROM audited;

  -- Normalize existing rows that are not yet in the free-access end state.
  -- Keep suspended; promote pending/expired/active variants to active;
  -- force manual_grant; clear expiry. Do not touch suspension metadata.
  WITH before AS (
    SELECT
      e.organization_id,
      e.status AS from_status,
      e.access_source AS from_access_source,
      e.expires_at AS from_expires_at
    FROM public.organization_entitlements e
    JOIN public.organizations o ON o.id = e.organization_id
    WHERE o.deleted_at IS NULL
      AND (
        e.expires_at IS NOT NULL
        OR e.access_source IS DISTINCT FROM 'manual_grant'
        OR e.status NOT IN ('active', 'suspended')
      )
  ),
  updated AS (
    UPDATE public.organization_entitlements e
    SET
      status = CASE
        WHEN e.status = 'suspended' THEN 'suspended'
        ELSE 'active'
      END,
      access_source = 'manual_grant',
      expires_at = NULL,
      notes = COALESCE(e.notes, 'normalized for free-access phase'),
      updated_at = NOW()
    FROM before b
    WHERE e.organization_id = b.organization_id
    RETURNING
      e.organization_id,
      e.status AS to_status,
      e.access_source AS to_access_source,
      e.expires_at AS to_expires_at
  ),
  audited AS (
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
      u.organization_id,
      'system',
      NULL,
      'free_access_normalization',
      b.from_status,
      u.to_status,
      b.from_access_source,
      u.to_access_source,
      b.from_expires_at,
      u.to_expires_at,
      'remove organization cap; free access phase',
      jsonb_build_object(
        'migration',
        '20261202150000_free_access_no_organization_cap'
      )
    FROM updated u
    JOIN before b ON b.organization_id = u.organization_id
    RETURNING organization_id
  )
  SELECT COUNT(*)::INTEGER INTO v_updated FROM audited;

  RETURN v_backfill + v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public._apply_free_access_normalization() FROM PUBLIC;
REVOKE ALL ON FUNCTION public._apply_free_access_normalization() FROM anon;
REVOKE ALL ON FUNCTION public._apply_free_access_normalization() FROM authenticated;
GRANT EXECUTE ON FUNCTION public._apply_free_access_normalization() TO service_role;

SELECT public._apply_free_access_normalization();

-- Intentionally do NOT update public_signup_enabled here. Preserve whatever
-- value the owner already configured (including disabled).

-- Drop the hard cap column last (functions above no longer reference it).
ALTER TABLE public.organization_entitlement_pilot_quota
  DROP COLUMN IF EXISTS admitted_count;
