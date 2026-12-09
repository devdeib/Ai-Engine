"use server";

/**
 * Platform-admin suspend and reactivate for one organization.
 *
 * requirePlatformAdmin() runs before the service-role client is created.
 * The actor id is the authenticated platform admin. Client input cannot
 * select an actor, an actor type, or any action other than the two
 * functions below. Both writes go through mutate_organization_entitlement.
 */
import "server-only";
import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { z } from "zod";
import type {
  Database,
  OrganizationEntitlementAccessSource,
  OrganizationEntitlementStatus,
} from "@/lib/db/types";
import { OperationalError, ValidationError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { requirePlatformAdmin } from "@/modules/platform-admin/require-platform-admin";

const ACCESS_UNAVAILABLE = "Platform administration is temporarily unavailable.";

const STATUSES = new Set<OrganizationEntitlementStatus>([
  "active",
  "suspended",
  "expired",
  "pending",
]);

const ACCESS_SOURCES = new Set<OrganizationEntitlementAccessSource>([
  "pilot_free",
  "manual_grant",
  "trial",
  "paid",
  "none",
]);

const KNOWN_RPC_CODES = new Set([
  "INVALID_INPUT",
  "INVALID_ACTION",
  "ORG_NOT_FOUND",
  "ORG_DELETED",
  "ENTITLEMENT_NOT_FOUND",
  "REASON_REQUIRED",
  "REJECT",
  "EXPIRATION_DISABLED",
  "PUBLIC_SIGNUP_DISABLED",
  "QUOTA_DISABLED",
]);

const organizationAccessInputSchema = z.object({
  organizationId: z.string().uuid("Organization ID must be a valid UUID"),
  reason: z
    .string()
    .trim()
    .min(1, "A reason is required.")
    .max(500, "The reason must be 500 characters or fewer."),
});

type MutateOrganizationEntitlementArgs =
  Database["public"]["Functions"]["mutate_organization_entitlement"]["Args"];

export type OrganizationAccessAction =
  | "suspend"
  | "reactivate"
  | "grant_manual"
  | "revoke_grant";

export interface OrganizationAccessSuccess {
  organizationId: string;
  action: OrganizationAccessAction;
  status: OrganizationEntitlementStatus;
  accessSource: OrganizationEntitlementAccessSource;
  idempotent: boolean;
}

export type OrganizationAccessMutationResult =
  | { ok: true; data: OrganizationAccessSuccess }
  | { ok: false; error: { code: string; message: string } };

interface RpcSuccess {
  ok: true;
  organizationId: string;
  action: string;
  status: string;
  accessSource: string;
  idempotent: boolean;
}

interface RpcFailure {
  ok: false;
  code: string;
  message: string;
}

export async function suspendOrganizationAccess(
  input: unknown
): Promise<OrganizationAccessMutationResult> {
  return mutateOrganizationAccess("suspend", input);
}

export async function reactivateOrganizationAccess(
  input: unknown
): Promise<OrganizationAccessMutationResult> {
  return mutateOrganizationAccess("reactivate", input);
}

export async function grantOrganizationAccess(
  input: unknown
): Promise<OrganizationAccessMutationResult> {
  return mutateOrganizationAccess("grant_manual", input);
}

export async function revokeOrganizationAccess(
  input: unknown
): Promise<OrganizationAccessMutationResult> {
  return mutateOrganizationAccess("revoke_grant", input);
}

async function mutateOrganizationAccess(
  action: OrganizationAccessAction,
  input: unknown
): Promise<OrganizationAccessMutationResult> {
  const adminIdentity = await requirePlatformAdmin();

  const parsed = organizationAccessInputSchema.safeParse(input);
  if (!parsed.success) {
    throw new ValidationError(
      "Invalid organization access request",
      parsed.error.flatten().fieldErrors
    );
  }

  const args: MutateOrganizationEntitlementArgs = {
    p_organization_id: parsed.data.organizationId,
    p_action: action,
    p_actor_type: "platform_admin",
    p_actor_user_id: adminIdentity.userId,
    p_reason: parsed.data.reason,
  };

  let admin: ReturnType<typeof createAdminClient>;
  try {
    admin = createAdminClient();
  } catch (error) {
    unstable_rethrow(error);
    logger.error("Organization access mutation failed", {
      organizationId: parsed.data.organizationId,
      userId: adminIdentity.userId,
      code: "CLIENT_CONSTRUCTION_FAILED",
    });
    throw new OperationalError(ACCESS_UNAVAILABLE);
  }

  let data: unknown;
  let rpcError: { code?: string } | null;
  try {
    // Hand-written Database types omit Relationships, so the PostgREST
    // client cannot infer this RPC. Args are still checked above.
    const result = await admin.rpc(
      "mutate_organization_entitlement" as never,
      args as never
    );
    data = result.data;
    rpcError = result.error;
  } catch (error) {
    unstable_rethrow(error);
    logger.error("Organization access mutation failed", {
      organizationId: parsed.data.organizationId,
      userId: adminIdentity.userId,
      code: "RPC_FAILED",
    });
    throw new OperationalError(ACCESS_UNAVAILABLE);
  }

  if (rpcError) {
    logger.error("Organization access mutation failed", {
      organizationId: parsed.data.organizationId,
      userId: adminIdentity.userId,
      code: safeCode(rpcError.code),
    });
    throw new OperationalError(ACCESS_UNAVAILABLE);
  }

  const payload = readRpcPayload(data);
  if (!payload) {
    logger.error("Organization access mutation failed", {
      organizationId: parsed.data.organizationId,
      userId: adminIdentity.userId,
      code: "UNEXPECTED_PAYLOAD",
    });
    throw new OperationalError(ACCESS_UNAVAILABLE);
  }

  if (!payload.ok) {
    logger.warn("Organization access mutation rejected", {
      organizationId: parsed.data.organizationId,
      userId: adminIdentity.userId,
      code: KNOWN_RPC_CODES.has(payload.code) ? payload.code : "RPC_REJECTED",
    });
    return { ok: false, error: mapRpcRejection(payload.code, payload.message) };
  }

  if (!isExpectedSuccess(payload, action, parsed.data.organizationId)) {
    logger.error("Organization access mutation failed", {
      organizationId: parsed.data.organizationId,
      userId: adminIdentity.userId,
      code: "UNEXPECTED_PAYLOAD",
    });
    throw new OperationalError(ACCESS_UNAVAILABLE);
  }

  revalidatePath(`/admin/organizations/${parsed.data.organizationId}`);
  revalidatePath("/admin/audit");

  return {
    ok: true,
    data: {
      organizationId: parsed.data.organizationId,
      action,
      status: payload.status as OrganizationEntitlementStatus,
      accessSource: payload.accessSource as OrganizationEntitlementAccessSource,
      idempotent: payload.idempotent,
    },
  };
}

function readRpcPayload(data: unknown): RpcSuccess | RpcFailure | null {
  if (!data || typeof data !== "object") {
    return null;
  }

  const record = data as Record<string, unknown>;
  if (record.ok === true) {
    if (
      typeof record.organization_id !== "string" ||
      typeof record.action !== "string" ||
      typeof record.status !== "string" ||
      typeof record.access_source !== "string" ||
      typeof record.idempotent !== "boolean"
    ) {
      return null;
    }
    return {
      ok: true,
      organizationId: record.organization_id,
      action: record.action,
      status: record.status,
      accessSource: record.access_source,
      idempotent: record.idempotent,
    };
  }

  if (
    record.ok === false &&
    record.error &&
    typeof record.error === "object" &&
    typeof (record.error as { code?: unknown }).code === "string"
  ) {
    const error = record.error as { code: string; message?: unknown };
    return {
      ok: false,
      code: error.code,
      message: typeof error.message === "string" ? error.message : "",
    };
  }

  return null;
}

function isExpectedSuccess(
  payload: RpcSuccess,
  action: OrganizationAccessAction,
  organizationId: string
): boolean {
  return (
    payload.action === action &&
    payload.organizationId.toLowerCase() === organizationId.toLowerCase() &&
    STATUSES.has(payload.status as OrganizationEntitlementStatus) &&
    ACCESS_SOURCES.has(payload.accessSource as OrganizationEntitlementAccessSource) &&
    statusMatchesAction(action, payload.status) &&
    sourceMatchesAction(action, payload.accessSource) &&
    idempotentMatchesAction(action, payload.idempotent)
  );
}

function statusMatchesAction(
  action: OrganizationAccessAction,
  status: string
): boolean {
  if (action === "suspend") {
    return status === "suspended";
  }
  if (action === "grant_manual") {
    return status === "active" || status === "suspended";
  }
  if (action === "revoke_grant") {
    return status === "pending" || status === "suspended" || status === "expired";
  }
  return status === "active";
}

function sourceMatchesAction(
  action: OrganizationAccessAction,
  accessSource: string
): boolean {
  if (action === "grant_manual") {
    return accessSource === "manual_grant";
  }
  if (action === "revoke_grant") {
    return accessSource === "none";
  }
  return true;
}

function idempotentMatchesAction(
  action: OrganizationAccessAction,
  idempotent: boolean
): boolean {
  if (action === "reactivate" || action === "revoke_grant") {
    return idempotent === false;
  }
  return true;
}

function mapRpcRejection(
  code: string,
  rpcMessage: string
): { code: string; message: string } {
  if (code === "REJECT") {
    if (rpcMessage === "reactivate rejected because access_source is none") {
      return {
        code: "ACCESS_SOURCE_NONE",
        message:
          "Reactivation cannot grant access when the organization has no access source.",
      };
    }
    if (rpcMessage === "reactivate rejected for active entitlement") {
      return {
        code: "ALREADY_ACTIVE",
        message: "This organization is already active.",
      };
    }
    if (rpcMessage === "reactivate rejected for current status") {
      return {
        code: "INVALID_STATE",
        message: "This organization cannot be reactivated from its current status.",
      };
    }
    if (rpcMessage === "revoke_grant requires manual_grant/trial/paid source") {
      return {
        code: "INVALID_STATE",
        message: "This organization does not have free access that can be revoked.",
      };
    }
    return {
      code: "INVALID_STATE",
      message: "This organization cannot be changed from its current access state.",
    };
  }

  if (code === "REASON_REQUIRED") {
    return { code, message: "A reason is required." };
  }
  if (code === "ORG_NOT_FOUND") {
    return { code, message: "This organization could not be found." };
  }
  if (code === "ENTITLEMENT_NOT_FOUND") {
    return { code, message: "This organization has no access record." };
  }
  if (code === "ORG_DELETED") {
    return { code, message: "This organization could not be updated." };
  }
  if (code === "INVALID_INPUT" || code === "INVALID_ACTION") {
    return {
      code: "INVALID_INPUT",
      message: "The organization access request is invalid.",
    };
  }

  return {
    code: "ACCESS_CHANGE_REJECTED",
    message: "This organization access change could not be completed.",
  };
}

function safeCode(code: string | undefined): string {
  if (code && /^[A-Za-z0-9_]{1,64}$/.test(code)) {
    return code;
  }
  return "RPC_FAILED";
}
