-- =============================================================================
-- Migration: Reject reactivate for soft-deleted organizations
-- Created:   2026-12-04
-- Depends-on: 20261202144205_free_access_no_organization_cap.sql
--
-- PURPOSE
-- -------
-- mutate_organization_entitlement('reactivate') must not change a
-- soft-deleted organization. Return ORG_DELETED before any entitlement
-- update or entitlement event insert.
--
-- The function signature, SECURITY DEFINER, search_path, and lock order
-- stay the same. CREATE OR REPLACE keeps the existing service_role-only
-- EXECUTE privilege. This migration does not change role privileges.
-- =============================================================================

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
      IF v_org_deleted_at IS NOT NULL THEN
        RETURN public._entitlement_error(
          'ORG_DELETED',
          'reactivate rejected because the organization is soft-deleted'
        );
      END IF;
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
