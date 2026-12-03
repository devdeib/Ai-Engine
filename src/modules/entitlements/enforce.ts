/**
 * Server-only organization access enforcement.
 *
 * Tenant sessions cannot read organization_entitlements. RLS is enabled and
 * SELECT is revoked from anon and authenticated. organizations.deleted_at is
 * also hidden from members, because the member SELECT policy requires
 * deleted_at IS NULL.
 *
 * This module reads both facts with the service-role client. Callers must
 * already have authenticated the user and verified organization membership,
 * or they must be a trusted system boundary (a claimed job, or a webhook
 * whose signature was verified against the channel account). The service-role
 * client is never returned and database errors are never forwarded.
 *
 * Allowed only when the organization exists, is not soft-deleted, has an
 * entitlement row, status is active, and access_source is pilot_free,
 * manual_grant, trial, or paid. Missing rows are denied. expires_at is not
 * an access input during free access.
 */
import "server-only";
import { cache } from "react";
import { unstable_rethrow } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";
import { OperationalError, TenantAccessError } from "@/lib/errors";
import { logger } from "@/lib/logger";

const ORGANIZATION_UNAVAILABLE =
  "The service is temporarily unavailable. Try again later.";

const ALLOWED_ACCESS_SOURCES = new Set([
  "pilot_free",
  "manual_grant",
  "trial",
  "paid",
]);

const ORGANIZATION_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function organizationEntitlementAllowsAccess(input: {
  deletedAt: string | null;
  status: string | null;
  accessSource: string | null;
}): boolean {
  if (input.deletedAt !== null) {
    return false;
  }
  if (input.status !== "active") {
    return false;
  }
  if (input.accessSource === null || !ALLOWED_ACCESS_SOURCES.has(input.accessSource)) {
    return false;
  }
  return true;
}

async function loadOrganizationEntitlement(organizationId: string): Promise<void> {
  if (!ORGANIZATION_ID_PATTERN.test(organizationId)) {
    throw new TenantAccessError();
  }

  let admin: ReturnType<typeof createAdminClient>;
  try {
    admin = createAdminClient();
  } catch (error) {
    unstable_rethrow(error);
    logger.error("Organization entitlement lookup failed", {
      code: "CLIENT_CONSTRUCTION_FAILED",
    });
    throw new OperationalError(ORGANIZATION_UNAVAILABLE);
  }

  let organizationResult: {
    data: { id: string; deleted_at: string | null } | null;
    error: { code?: string } | null;
  };
  let entitlementResult: {
    data: { status: string; access_source: string } | null;
    error: { code?: string } | null;
  };

  try {
    [organizationResult, entitlementResult] = await Promise.all([
      admin
        .from("organizations")
        .select("id, deleted_at")
        .eq("id", organizationId)
        .maybeSingle(),
      admin
        .from("organization_entitlements")
        .select("status, access_source")
        .eq("organization_id", organizationId)
        .maybeSingle(),
    ]);
  } catch (error) {
    unstable_rethrow(error);
    logger.error("Organization entitlement lookup failed", {
      organizationId,
      code: "LOOKUP_FAILED",
    });
    throw new OperationalError(ORGANIZATION_UNAVAILABLE);
  }

  if (organizationResult.error || entitlementResult.error) {
    logger.error("Organization entitlement lookup failed", {
      organizationId,
      code:
        organizationResult.error?.code ??
        entitlementResult.error?.code ??
        "LOOKUP_FAILED",
    });
    throw new OperationalError(ORGANIZATION_UNAVAILABLE);
  }

  if (
    !organizationResult.data ||
    organizationResult.data.id.toLowerCase() !== organizationId.toLowerCase()
  ) {
    throw new TenantAccessError();
  }

  const entitlement = entitlementResult.data;
  const allowed = organizationEntitlementAllowsAccess({
    deletedAt: organizationResult.data.deleted_at,
    status: entitlement?.status ?? null,
    accessSource: entitlement?.access_source ?? null,
  });

  if (!allowed) {
    throw new TenantAccessError();
  }
}

export const assertOrganizationEntitlement = cache(loadOrganizationEntitlement);
