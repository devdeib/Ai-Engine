-- =============================================================================
-- Migration: Organization entitlement enforcement in tenant RLS
-- Created:   2026-12-03
-- Depends-on: 20261202144205_free_access_no_organization_cap.sql
--             20260830000001_channel_account_lifecycle_rls.sql
--             20260830000002_channel_identity_attach.sql
--             20260831000001_organization_sales_profiles.sql
--
-- PURPOSE
-- -------
-- Authenticated PostgREST sessions can read tenant tables when membership
-- RLS allows it. This adds one boolean helper and ANDs it into every
-- existing tenant policy. Membership conditions stay in each policy.
--
-- The helper is SECURITY DEFINER because authenticated has no SELECT on
-- organization_entitlements, and a direct read of organizations from an
-- organizations policy would recurse. It returns only a boolean. A caller
-- who is not a member receives false, so the boolean does not reveal another
-- tenant's status.
--
-- service_role keeps BYPASSRLS. These policies do not apply to it.
-- Profiles, channel_account_secrets, entitlement tables, platform-admin
-- tables, and signup rate-limit tables are unchanged.
--
-- ROLLBACK
-- --------
-- Recreate the previous policies from the migrations that last defined them,
-- using only auth_user_role_in_org (and deleted_at on organizations SELECT).
-- Then:
--   DROP FUNCTION public.organization_entitlement_allows_access(UUID);
-- Do not drop tenant tables.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.organization_entitlement_allows_access(
  p_organization_id UUID
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.organization_members AS members
    JOIN public.organizations AS organizations
      ON organizations.id = members.organization_id
    JOIN public.organization_entitlements AS entitlements
      ON entitlements.organization_id = organizations.id
    WHERE members.organization_id = p_organization_id
      AND members.user_id = auth.uid()
      AND organizations.id = p_organization_id
      AND organizations.deleted_at IS NULL
      AND entitlements.status = 'active'
      AND entitlements.access_source IN (
        'pilot_free',
        'manual_grant',
        'trial',
        'paid'
      )
  );
$$;

REVOKE ALL ON FUNCTION public.organization_entitlement_allows_access(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.organization_entitlement_allows_access(UUID) FROM anon;
REVOKE ALL ON FUNCTION public.organization_entitlement_allows_access(UUID) FROM authenticated;
REVOKE ALL ON FUNCTION public.organization_entitlement_allows_access(UUID) FROM service_role;
GRANT EXECUTE ON FUNCTION public.organization_entitlement_allows_access(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.organization_entitlement_allows_access(UUID) TO service_role;

-- ---------------------------------------------------------------------------
-- organizations
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS "organizations: members can select" ON public.organizations;
CREATE POLICY "organizations: members can select"
  ON public.organizations
  FOR SELECT
  USING (
    public.auth_user_role_in_org(id) IS NOT NULL
    AND deleted_at IS NULL
    AND public.organization_entitlement_allows_access(id)
  );

DROP POLICY IF EXISTS "organizations: owners and admins can update" ON public.organizations;
CREATE POLICY "organizations: owners and admins can update"
  ON public.organizations
  FOR UPDATE
  USING (
    public.auth_user_role_in_org(id) IN ('owner', 'admin')
    AND public.organization_entitlement_allows_access(id)
  )
  WITH CHECK (
    public.auth_user_role_in_org(id) IN ('owner', 'admin')
    AND public.organization_entitlement_allows_access(id)
  );

-- ---------------------------------------------------------------------------
-- organization_members
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS "organization_members: members can select own org"
  ON public.organization_members;
CREATE POLICY "organization_members: members can select own org"
  ON public.organization_members
  FOR SELECT
  USING (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  );

DROP POLICY IF EXISTS "organization_members: owners and admins can insert"
  ON public.organization_members;
CREATE POLICY "organization_members: owners and admins can insert"
  ON public.organization_members
  FOR INSERT
  WITH CHECK (
    public.auth_user_role_in_org(organization_id) IN ('owner', 'admin')
    AND public.organization_entitlement_allows_access(organization_id)
  );

DROP POLICY IF EXISTS "organization_members: owners and admins can update"
  ON public.organization_members;
CREATE POLICY "organization_members: owners and admins can update"
  ON public.organization_members
  FOR UPDATE
  USING (
    public.auth_user_role_in_org(organization_id) IN ('owner', 'admin')
    AND public.organization_entitlement_allows_access(organization_id)
  );

DROP POLICY IF EXISTS "organization_members: owners and admins can delete"
  ON public.organization_members;
CREATE POLICY "organization_members: owners and admins can delete"
  ON public.organization_members
  FOR DELETE
  USING (
    public.auth_user_role_in_org(organization_id) IN ('owner', 'admin')
    AND public.organization_entitlement_allows_access(organization_id)
  );

-- ---------------------------------------------------------------------------
-- leads
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS "leads: members can select" ON public.leads;
CREATE POLICY "leads: members can select"
  ON public.leads
  FOR SELECT
  USING (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  );

DROP POLICY IF EXISTS "leads: members can insert" ON public.leads;
CREATE POLICY "leads: members can insert"
  ON public.leads
  FOR INSERT
  WITH CHECK (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  );

DROP POLICY IF EXISTS "leads: members can update" ON public.leads;
CREATE POLICY "leads: members can update"
  ON public.leads
  FOR UPDATE
  USING (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  )
  WITH CHECK (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  );

DROP POLICY IF EXISTS "leads: owners and admins can delete" ON public.leads;
CREATE POLICY "leads: owners and admins can delete"
  ON public.leads
  FOR DELETE
  USING (
    public.auth_user_role_in_org(organization_id) IN ('owner', 'admin')
    AND public.organization_entitlement_allows_access(organization_id)
  );

-- ---------------------------------------------------------------------------
-- lead_activities
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS "lead_activities: members can select" ON public.lead_activities;
CREATE POLICY "lead_activities: members can select"
  ON public.lead_activities
  FOR SELECT
  USING (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  );

DROP POLICY IF EXISTS "lead_activities: members can insert" ON public.lead_activities;
CREATE POLICY "lead_activities: members can insert"
  ON public.lead_activities
  FOR INSERT
  WITH CHECK (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  );

-- ---------------------------------------------------------------------------
-- conversations and messages
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS "conversations: members can select" ON public.conversations;
CREATE POLICY "conversations: members can select"
  ON public.conversations
  FOR SELECT
  USING (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  );

DROP POLICY IF EXISTS "conversations: members can insert" ON public.conversations;
CREATE POLICY "conversations: members can insert"
  ON public.conversations
  FOR INSERT
  WITH CHECK (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  );

DROP POLICY IF EXISTS "conversations: members can update" ON public.conversations;
CREATE POLICY "conversations: members can update"
  ON public.conversations
  FOR UPDATE
  USING (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  )
  WITH CHECK (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  );

DROP POLICY IF EXISTS "messages: members can select" ON public.messages;
CREATE POLICY "messages: members can select"
  ON public.messages
  FOR SELECT
  USING (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  );

DROP POLICY IF EXISTS "messages: members can insert" ON public.messages;
CREATE POLICY "messages: members can insert"
  ON public.messages
  FOR INSERT
  WITH CHECK (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  );

-- ---------------------------------------------------------------------------
-- lead_follow_ups and appointments
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS "lead_follow_ups: members can select" ON public.lead_follow_ups;
CREATE POLICY "lead_follow_ups: members can select"
  ON public.lead_follow_ups
  FOR SELECT
  USING (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  );

DROP POLICY IF EXISTS "lead_follow_ups: members can insert" ON public.lead_follow_ups;
CREATE POLICY "lead_follow_ups: members can insert"
  ON public.lead_follow_ups
  FOR INSERT
  WITH CHECK (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  );

DROP POLICY IF EXISTS "lead_follow_ups: members can update" ON public.lead_follow_ups;
CREATE POLICY "lead_follow_ups: members can update"
  ON public.lead_follow_ups
  FOR UPDATE
  USING (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  )
  WITH CHECK (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  );

DROP POLICY IF EXISTS "appointments: members can select" ON public.appointments;
CREATE POLICY "appointments: members can select"
  ON public.appointments
  FOR SELECT
  USING (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  );

DROP POLICY IF EXISTS "appointments: members can insert" ON public.appointments;
CREATE POLICY "appointments: members can insert"
  ON public.appointments
  FOR INSERT
  WITH CHECK (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  );

DROP POLICY IF EXISTS "appointments: members can update" ON public.appointments;
CREATE POLICY "appointments: members can update"
  ON public.appointments
  FOR UPDATE
  USING (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  )
  WITH CHECK (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  );

-- ---------------------------------------------------------------------------
-- AI tables
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS "ai_execution_jobs: members can select" ON public.ai_execution_jobs;
CREATE POLICY "ai_execution_jobs: members can select"
  ON public.ai_execution_jobs
  FOR SELECT
  USING (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  );

DROP POLICY IF EXISTS "ai_execution_jobs: members can insert" ON public.ai_execution_jobs;
CREATE POLICY "ai_execution_jobs: members can insert"
  ON public.ai_execution_jobs
  FOR INSERT
  WITH CHECK (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  );

DROP POLICY IF EXISTS "ai_execution_jobs: members can update" ON public.ai_execution_jobs;
CREATE POLICY "ai_execution_jobs: members can update"
  ON public.ai_execution_jobs
  FOR UPDATE
  USING (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  )
  WITH CHECK (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  );

DROP POLICY IF EXISTS "ai_tool_actions: members can select" ON public.ai_tool_actions;
CREATE POLICY "ai_tool_actions: members can select"
  ON public.ai_tool_actions
  FOR SELECT
  USING (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  );

DROP POLICY IF EXISTS "ai_tool_actions: members can insert" ON public.ai_tool_actions;
CREATE POLICY "ai_tool_actions: members can insert"
  ON public.ai_tool_actions
  FOR INSERT
  WITH CHECK (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  );

DROP POLICY IF EXISTS "ai_tool_actions: members can update" ON public.ai_tool_actions;
CREATE POLICY "ai_tool_actions: members can update"
  ON public.ai_tool_actions
  FOR UPDATE
  USING (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  )
  WITH CHECK (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  );

DROP POLICY IF EXISTS "ai_sales_analyses: members can select" ON public.ai_sales_analyses;
CREATE POLICY "ai_sales_analyses: members can select"
  ON public.ai_sales_analyses
  FOR SELECT
  USING (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  );

DROP POLICY IF EXISTS "ai_sales_analyses: members can insert" ON public.ai_sales_analyses;
CREATE POLICY "ai_sales_analyses: members can insert"
  ON public.ai_sales_analyses
  FOR INSERT
  WITH CHECK (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  );

DROP POLICY IF EXISTS "ai_sales_analyses: members can update" ON public.ai_sales_analyses;
CREATE POLICY "ai_sales_analyses: members can update"
  ON public.ai_sales_analyses
  FOR UPDATE
  USING (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  )
  WITH CHECK (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  );

DROP POLICY IF EXISTS "ai_sales_recommendations: members can select"
  ON public.ai_sales_recommendations;
CREATE POLICY "ai_sales_recommendations: members can select"
  ON public.ai_sales_recommendations
  FOR SELECT
  USING (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  );

DROP POLICY IF EXISTS "ai_sales_recommendations: members can insert"
  ON public.ai_sales_recommendations;
CREATE POLICY "ai_sales_recommendations: members can insert"
  ON public.ai_sales_recommendations
  FOR INSERT
  WITH CHECK (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  );

DROP POLICY IF EXISTS "ai_sales_recommendations: members can update"
  ON public.ai_sales_recommendations;
CREATE POLICY "ai_sales_recommendations: members can update"
  ON public.ai_sales_recommendations
  FOR UPDATE
  USING (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  )
  WITH CHECK (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  );

-- ---------------------------------------------------------------------------
-- channels
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS "channel_accounts: members can select" ON public.channel_accounts;
CREATE POLICY "channel_accounts: members can select"
  ON public.channel_accounts
  FOR SELECT
  USING (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  );

DROP POLICY IF EXISTS "channel_accounts: members can insert" ON public.channel_accounts;
DROP POLICY IF EXISTS "channel_accounts: owners and admins can insert" ON public.channel_accounts;
CREATE POLICY "channel_accounts: owners and admins can insert"
  ON public.channel_accounts
  FOR INSERT
  WITH CHECK (
    public.auth_user_role_in_org(organization_id) IN ('owner', 'admin')
    AND public.organization_entitlement_allows_access(organization_id)
  );

DROP POLICY IF EXISTS "channel_accounts: members can update" ON public.channel_accounts;
DROP POLICY IF EXISTS "channel_accounts: owners and admins can update" ON public.channel_accounts;
CREATE POLICY "channel_accounts: owners and admins can update"
  ON public.channel_accounts
  FOR UPDATE
  USING (
    public.auth_user_role_in_org(organization_id) IN ('owner', 'admin')
    AND public.organization_entitlement_allows_access(organization_id)
  )
  WITH CHECK (
    public.auth_user_role_in_org(organization_id) IN ('owner', 'admin')
    AND public.organization_entitlement_allows_access(organization_id)
  );

DROP POLICY IF EXISTS "channel_identities: members can select" ON public.channel_identities;
CREATE POLICY "channel_identities: members can select"
  ON public.channel_identities
  FOR SELECT
  USING (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  );

DROP POLICY IF EXISTS "channel_identities: members can update" ON public.channel_identities;
CREATE POLICY "channel_identities: members can update"
  ON public.channel_identities
  FOR UPDATE
  USING (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  )
  WITH CHECK (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  );

DROP POLICY IF EXISTS "channel_message_refs: members can select" ON public.channel_message_refs;
CREATE POLICY "channel_message_refs: members can select"
  ON public.channel_message_refs
  FOR SELECT
  USING (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  );

DROP POLICY IF EXISTS "channel_delivery_jobs: members can select" ON public.channel_delivery_jobs;
CREATE POLICY "channel_delivery_jobs: members can select"
  ON public.channel_delivery_jobs
  FOR SELECT
  USING (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  );

DROP POLICY IF EXISTS "channel_delivery_jobs: members can insert" ON public.channel_delivery_jobs;
CREATE POLICY "channel_delivery_jobs: members can insert"
  ON public.channel_delivery_jobs
  FOR INSERT
  WITH CHECK (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  );

DROP POLICY IF EXISTS "channel_delivery_jobs: members can update" ON public.channel_delivery_jobs;
CREATE POLICY "channel_delivery_jobs: members can update"
  ON public.channel_delivery_jobs
  FOR UPDATE
  USING (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  )
  WITH CHECK (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  );

-- ---------------------------------------------------------------------------
-- organization_sales_profiles
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS "organization_sales_profiles: members can select"
  ON public.organization_sales_profiles;
CREATE POLICY "organization_sales_profiles: members can select"
  ON public.organization_sales_profiles
  FOR SELECT
  USING (
    public.auth_user_role_in_org(organization_id) IS NOT NULL
    AND public.organization_entitlement_allows_access(organization_id)
  );

DROP POLICY IF EXISTS "organization_sales_profiles: owners and admins can insert"
  ON public.organization_sales_profiles;
CREATE POLICY "organization_sales_profiles: owners and admins can insert"
  ON public.organization_sales_profiles
  FOR INSERT
  WITH CHECK (
    public.auth_user_role_in_org(organization_id) IN ('owner', 'admin')
    AND public.organization_entitlement_allows_access(organization_id)
  );

DROP POLICY IF EXISTS "organization_sales_profiles: owners and admins can update"
  ON public.organization_sales_profiles;
CREATE POLICY "organization_sales_profiles: owners and admins can update"
  ON public.organization_sales_profiles
  FOR UPDATE
  USING (
    public.auth_user_role_in_org(organization_id) IN ('owner', 'admin')
    AND public.organization_entitlement_allows_access(organization_id)
  )
  WITH CHECK (
    public.auth_user_role_in_org(organization_id) IN ('owner', 'admin')
    AND public.organization_entitlement_allows_access(organization_id)
  );
