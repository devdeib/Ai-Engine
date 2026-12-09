import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  AuthenticationError,
  AuthorizationError,
  OperationalError,
  ValidationError,
} from "@/lib/errors";

const requirePlatformAdmin = vi.fn();
const createAdminClient = vi.fn();
const revalidatePath = vi.fn();
const loggerError = vi.fn();
const loggerWarn = vi.fn();

vi.mock("@/modules/platform-admin/require-platform-admin", () => ({
  requirePlatformAdmin: () => requirePlatformAdmin(),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => createAdminClient(),
}));

vi.mock("next/cache", () => ({
  revalidatePath: (...args: unknown[]) => revalidatePath(...args),
}));

vi.mock("@/lib/logger", () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: (...args: unknown[]) => loggerWarn(...args),
    error: (...args: unknown[]) => loggerError(...args),
  },
}));

import {
  grantOrganizationAccess,
  reactivateOrganizationAccess,
  revokeOrganizationAccess,
  suspendOrganizationAccess,
} from "@/modules/platform-admin/organization-access";

const ADMIN_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_ID = "22222222-2222-4222-8222-222222222222";
const ORG_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const EVENT_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function platformAdmin() {
  requirePlatformAdmin.mockResolvedValue({
    userId: ADMIN_ID,
    email: "admin@example.com",
    displayName: "Platform Admin",
  });
}

function mockRpc(
  result:
    | { data: unknown; error: { code?: string; message?: string } | null }
    | Error
) {
  const rpc = vi.fn(async () => {
    if (result instanceof Error) {
      throw result;
    }
    return result;
  });
  const from = vi.fn(() => {
    throw new Error("direct table access is not allowed");
  });
  createAdminClient.mockReturnValue({ rpc, from });
  return { rpc, from };
}

function successPayload(input: {
  action: "suspend" | "reactivate";
  status: string;
  accessSource: string;
  idempotent?: boolean;
}) {
  return {
    ok: true,
    organization_id: ORG_ID,
    action: input.action,
    status: input.status,
    access_source: input.accessSource,
    idempotent: input.idempotent === true,
    event_id: EVENT_ID,
    access_still_denied: input.status !== "active",
  };
}

function rejection(code: string, message: string) {
  return {
    data: {
      ok: false,
      error: { code, message, details: { secret: "password=secret" } },
    },
    error: null,
  };
}

describe("organization access mutations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    platformAdmin();
  });

  it("does not create an admin client when the session is missing", async () => {
    requirePlatformAdmin.mockRejectedValue(new AuthenticationError());

    await expect(
      suspendOrganizationAccess({ organizationId: ORG_ID, reason: "ops hold" })
    ).rejects.toBeInstanceOf(AuthenticationError);

    expect(createAdminClient).not.toHaveBeenCalled();
  });

  it("does not create an admin client for a non-admin user", async () => {
    requirePlatformAdmin.mockRejectedValue(new AuthorizationError());

    await expect(
      reactivateOrganizationAccess({
        organizationId: ORG_ID,
        reason: "review complete",
      })
    ).rejects.toBeInstanceOf(AuthorizationError);

    expect(createAdminClient).not.toHaveBeenCalled();
  });

  it("sends the authenticated platform admin as the only actor", async () => {
    const admin = mockRpc({
      data: successPayload({
        action: "suspend",
        status: "suspended",
        accessSource: "manual_grant",
      }),
      error: null,
    });

    const result = await suspendOrganizationAccess({
      organizationId: ORG_ID,
      reason: "  ops hold  ",
      actorUserId: OTHER_ID,
      actorType: "signup",
      p_actor_user_id: OTHER_ID,
      p_actor_type: "system",
    });

    expect(result).toEqual({
      ok: true,
      data: {
        organizationId: ORG_ID,
        action: "suspend",
        status: "suspended",
        accessSource: "manual_grant",
        idempotent: false,
      },
    });
    expect(admin.rpc).toHaveBeenCalledTimes(1);
    expect(admin.rpc).toHaveBeenCalledWith("mutate_organization_entitlement", {
      p_organization_id: ORG_ID,
      p_action: "suspend",
      p_actor_type: "platform_admin",
      p_actor_user_id: ADMIN_ID,
      p_reason: "ops hold",
    });
    expect(admin.from).not.toHaveBeenCalled();
    expect(revalidatePath).toHaveBeenCalledWith(`/admin/organizations/${ORG_ID}`);
    expect(revalidatePath).toHaveBeenCalledWith("/admin/audit");
  });

  it.each(["", "   ", "\n\t "])(
    "rejects a blank suspend reason before the RPC (%j)",
    async (reason) => {
      const admin = mockRpc({ data: null, error: null });

      const error = await suspendOrganizationAccess({
        organizationId: ORG_ID,
        reason,
      }).catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(ValidationError);
      expect((error as ValidationError).details).toMatchObject({
        reason: ["A reason is required."],
      });
      expect(createAdminClient).not.toHaveBeenCalled();
      expect(admin.rpc).not.toHaveBeenCalled();
      expect(revalidatePath).not.toHaveBeenCalled();
    }
  );

  it("rejects a suspend reason longer than 500 characters before the RPC", async () => {
    const admin = mockRpc({ data: null, error: null });

    const error = await suspendOrganizationAccess({
      organizationId: ORG_ID,
      reason: "a".repeat(501),
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).details).toMatchObject({
      reason: ["The reason must be 500 characters or fewer."],
    });
    expect(createAdminClient).not.toHaveBeenCalled();
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  it("accepts a 500-character suspend reason", async () => {
    const reason = "a".repeat(500);
    const admin = mockRpc({
      data: successPayload({
        action: "suspend",
        status: "suspended",
        accessSource: "pilot_free",
      }),
      error: null,
    });

    const result = await suspendOrganizationAccess({
      organizationId: ORG_ID,
      reason,
    });

    expect(result).toMatchObject({
      ok: true,
      data: { status: "suspended", accessSource: "pilot_free" },
    });
    expect(admin.rpc).toHaveBeenCalledWith(
      "mutate_organization_entitlement",
      expect.objectContaining({ p_action: "suspend", p_reason: reason })
    );
  });

  it("reactivates through the RPC and revalidates both admin pages", async () => {
    const admin = mockRpc({
      data: successPayload({
        action: "reactivate",
        status: "active",
        accessSource: "manual_grant",
      }),
      error: null,
    });

    const result = await reactivateOrganizationAccess({
      organizationId: ORG_ID,
      reason: " review complete ",
      actorUserId: OTHER_ID,
    });

    expect(result).toEqual({
      ok: true,
      data: {
        organizationId: ORG_ID,
        action: "reactivate",
        status: "active",
        accessSource: "manual_grant",
        idempotent: false,
      },
    });
    expect(admin.rpc).toHaveBeenCalledWith("mutate_organization_entitlement", {
      p_organization_id: ORG_ID,
      p_action: "reactivate",
      p_actor_type: "platform_admin",
      p_actor_user_id: ADMIN_ID,
      p_reason: "review complete",
    });
    expect(revalidatePath).toHaveBeenCalledTimes(2);
    expect(revalidatePath).toHaveBeenNthCalledWith(
      1,
      `/admin/organizations/${ORG_ID}`
    );
    expect(revalidatePath).toHaveBeenNthCalledWith(2, "/admin/audit");
  });

  it("requires a reason before reactivation reaches the RPC", async () => {
    const admin = mockRpc({ data: null, error: null });

    await expect(
      reactivateOrganizationAccess({ organizationId: ORG_ID, reason: "   " })
    ).rejects.toBeInstanceOf(ValidationError);

    expect(createAdminClient).not.toHaveBeenCalled();
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  it.each([
    [
      "active",
      "reactivate rejected for active entitlement",
      "ALREADY_ACTIVE",
      "This organization is already active.",
    ],
    [
      "pending",
      "reactivate rejected for current status",
      "INVALID_STATE",
      "This organization cannot be reactivated from its current status.",
    ],
    [
      "source none",
      "reactivate rejected because access_source is none",
      "ACCESS_SOURCE_NONE",
      "Reactivation cannot grant access when the organization has no access source.",
    ],
  ] as const)(
    "maps a reactivate rejection for %s",
    async (_label, rpcMessage, code, message) => {
      const admin = mockRpc(rejection("REJECT", rpcMessage));

      const result = await reactivateOrganizationAccess({
        organizationId: ORG_ID,
        reason: "restore access",
      });

      expect(result).toEqual({ ok: false, error: { code, message } });
      expect(JSON.stringify(result)).not.toContain(rpcMessage);
      expect(JSON.stringify(result)).not.toContain("password=secret");
      expect(admin.rpc).toHaveBeenCalledTimes(1);
      expect(revalidatePath).not.toHaveBeenCalled();
    }
  );

  it("maps a known RPC rejection without the database message", async () => {
    mockRpc(
      rejection("ENTITLEMENT_NOT_FOUND", "organization entitlement row does not exist")
    );

    const result = await suspendOrganizationAccess({
      organizationId: ORG_ID,
      reason: "ops hold",
    });

    expect(result).toEqual({
      ok: false,
      error: {
        code: "ENTITLEMENT_NOT_FOUND",
        message: "This organization has no access record.",
      },
    });
    expect(JSON.stringify(result)).not.toContain("organization entitlement row");
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("hides an unrecognized RPC rejection", async () => {
    mockRpc(rejection("XX000", "password=secret internal detail"));

    const result = await suspendOrganizationAccess({
      organizationId: ORG_ID,
      reason: "ops hold",
    });

    expect(result).toEqual({
      ok: false,
      error: {
        code: "ACCESS_CHANGE_REJECTED",
        message: "This organization access change could not be completed.",
      },
    });
    expect(JSON.stringify(result)).not.toContain("password=secret");
    expect(JSON.stringify(loggerWarn.mock.calls)).not.toContain("password=secret");
  });

  it("treats a database error as an operational failure", async () => {
    mockRpc({
      data: null,
      error: { code: "57014", message: "password=secret statement timeout" },
    });

    const error = await suspendOrganizationAccess({
      organizationId: ORG_ID,
      reason: "ops hold",
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(OperationalError);
    expect((error as OperationalError).message).toBe(
      "Platform administration is temporarily unavailable."
    );
    expect((error as OperationalError).message).not.toContain("password=secret");
    expect(JSON.stringify(loggerError.mock.calls)).not.toContain("password=secret");
    expect(loggerError).toHaveBeenCalledWith(
      "Organization access mutation failed",
      expect.objectContaining({ code: "57014", organizationId: ORG_ID, userId: ADMIN_ID })
    );
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("treats a thrown database client error as an operational failure", async () => {
    mockRpc(new Error("connect ECONNREFUSED password=secret"));

    const error = await reactivateOrganizationAccess({
      organizationId: ORG_ID,
      reason: "review complete",
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(OperationalError);
    expect(JSON.stringify(error)).not.toContain("password=secret");
    expect(JSON.stringify(loggerError.mock.calls)).not.toContain("password=secret");
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  function entitlementSuccess(
    overrides: Record<string, unknown> = {}
  ): Record<string, unknown> {
    return {
      ok: true,
      organization_id: ORG_ID,
      action: "suspend",
      status: "suspended",
      access_source: "manual_grant",
      idempotent: false,
      event_id: EVENT_ID,
      ...overrides,
    };
  }

  const missingIdempotent = entitlementSuccess();
  delete missingIdempotent.idempotent;

  it.each([
    ["missing", missingIdempotent],
    ["null", entitlementSuccess({ idempotent: null })],
    ["string", entitlementSuccess({ idempotent: "false" })],
    ["number", entitlementSuccess({ idempotent: 0 })],
  ])(
    "rejects a suspend payload whose idempotent value is %s",
    async (_label, data) => {
      mockRpc({ data, error: null });

      await expect(
        suspendOrganizationAccess({ organizationId: ORG_ID, reason: "ops hold" })
      ).rejects.toBeInstanceOf(OperationalError);

      expect(revalidatePath).not.toHaveBeenCalled();
    }
  );

  it("rejects a suspend payload that returns active", async () => {
    mockRpc({
      data: entitlementSuccess({ status: "active", idempotent: false }),
      error: null,
    });

    await expect(
      suspendOrganizationAccess({ organizationId: ORG_ID, reason: "ops hold" })
    ).rejects.toBeInstanceOf(OperationalError);

    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("rejects a reactivate payload that returns suspended", async () => {
    mockRpc({
      data: entitlementSuccess({
        action: "reactivate",
        status: "suspended",
        idempotent: false,
      }),
      error: null,
    });

    await expect(
      reactivateOrganizationAccess({
        organizationId: ORG_ID,
        reason: "review complete",
      })
    ).rejects.toBeInstanceOf(OperationalError);

    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("accepts a suspend payload with idempotent true", async () => {
    mockRpc({
      data: entitlementSuccess({ idempotent: true }),
      error: null,
    });

    const result = await suspendOrganizationAccess({
      organizationId: ORG_ID,
      reason: "ops hold",
    });

    expect(result).toMatchObject({
      ok: true,
      data: { action: "suspend", status: "suspended", idempotent: true },
    });
  });

  it("accepts a suspend payload with idempotent false", async () => {
    mockRpc({
      data: entitlementSuccess({ idempotent: false }),
      error: null,
    });

    const result = await suspendOrganizationAccess({
      organizationId: ORG_ID,
      reason: "ops hold",
    });

    expect(result).toEqual({
      ok: true,
      data: {
        organizationId: ORG_ID,
        action: "suspend",
        status: "suspended",
        accessSource: "manual_grant",
        idempotent: false,
      },
    });
    expect(revalidatePath).toHaveBeenCalledWith(`/admin/organizations/${ORG_ID}`);
    expect(revalidatePath).toHaveBeenCalledWith("/admin/audit");
  });

  it("rejects a reactivate payload with idempotent true", async () => {
    mockRpc({
      data: entitlementSuccess({
        action: "reactivate",
        status: "active",
        idempotent: true,
      }),
      error: null,
    });

    await expect(
      reactivateOrganizationAccess({
        organizationId: ORG_ID,
        reason: "review complete",
      })
    ).rejects.toBeInstanceOf(OperationalError);

    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("accepts a reactivate payload with idempotent false", async () => {
    mockRpc({
      data: entitlementSuccess({
        action: "reactivate",
        status: "active",
        idempotent: false,
      }),
      error: null,
    });

    const result = await reactivateOrganizationAccess({
      organizationId: ORG_ID,
      reason: "review complete",
    });

    expect(result).toEqual({
      ok: true,
      data: {
        organizationId: ORG_ID,
        action: "reactivate",
        status: "active",
        accessSource: "manual_grant",
        idempotent: false,
      },
    });
    expect(revalidatePath).toHaveBeenCalledWith(`/admin/organizations/${ORG_ID}`);
    expect(revalidatePath).toHaveBeenCalledWith("/admin/audit");
  });

  it("maps a soft-deleted reactivate rejection without revalidating", async () => {
    mockRpc(rejection("ORG_DELETED", "reactivate rejected because the organization is soft-deleted"));

    const result = await reactivateOrganizationAccess({
      organizationId: ORG_ID,
      reason: "review complete",
    });

    expect(result).toEqual({
      ok: false,
      error: {
        code: "ORG_DELETED",
        message: "This organization could not be updated.",
      },
    });
    expect(JSON.stringify(result)).not.toContain("soft-deleted");
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("grants pending access as active free access", async () => {
    const admin = mockRpc({
      data: entitlementSuccess({
        action: "grant_manual",
        status: "active",
        access_source: "manual_grant",
        idempotent: false,
      }),
      error: null,
    });

    const result = await grantOrganizationAccess({
      organizationId: ORG_ID,
      reason: "  restore free access  ",
      actorUserId: OTHER_ID,
      p_actor_type: "signup",
    });

    expect(result).toEqual({
      ok: true,
      data: {
        organizationId: ORG_ID,
        action: "grant_manual",
        status: "active",
        accessSource: "manual_grant",
        idempotent: false,
      },
    });
    expect(admin.rpc).toHaveBeenCalledTimes(1);
    expect(admin.rpc).toHaveBeenCalledWith("mutate_organization_entitlement", {
      p_organization_id: ORG_ID,
      p_action: "grant_manual",
      p_actor_type: "platform_admin",
      p_actor_user_id: ADMIN_ID,
      p_reason: "restore free access",
    });
    expect(revalidatePath).toHaveBeenCalledWith(`/admin/organizations/${ORG_ID}`);
    expect(revalidatePath).toHaveBeenCalledWith("/admin/audit");
  });

  it("grants a suspended organization without clearing the suspension", async () => {
    mockRpc({
      data: entitlementSuccess({
        action: "grant_manual",
        status: "suspended",
        access_source: "manual_grant",
        idempotent: false,
      }),
      error: null,
    });

    const result = await grantOrganizationAccess({
      organizationId: ORG_ID,
      reason: "record free access",
    });

    expect(result).toMatchObject({
      ok: true,
      data: { status: "suspended", accessSource: "manual_grant", idempotent: false },
    });
  });

  it("accepts an idempotent grant of active free access", async () => {
    mockRpc({
      data: entitlementSuccess({
        action: "grant_manual",
        status: "active",
        access_source: "manual_grant",
        idempotent: true,
      }),
      error: null,
    });

    const result = await grantOrganizationAccess({
      organizationId: ORG_ID,
      reason: "already granted",
    });

    expect(result).toMatchObject({
      ok: true,
      data: { action: "grant_manual", idempotent: true },
    });
  });

  it("maps a soft-deleted grant rejection without revalidating", async () => {
    const admin = mockRpc(
      rejection("ORG_DELETED", "access grant rejected because the organization is soft-deleted")
    );

    const result = await grantOrganizationAccess({
      organizationId: ORG_ID,
      reason: "restore free access",
    });

    expect(result).toEqual({
      ok: false,
      error: {
        code: "ORG_DELETED",
        message: "This organization could not be updated.",
      },
    });
    expect(admin.rpc).toHaveBeenCalledTimes(1);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it.each([
    ["status", { status: "expired" }],
    ["source", { access_source: "pilot_free" }],
    ["organization", { organization_id: OTHER_ID }],
    ["idempotent", { idempotent: "true" }],
  ])("rejects a grant payload with an invalid %s", async (_label, override) => {
    mockRpc({
      data: entitlementSuccess({
        action: "grant_manual",
        status: "active",
        access_source: "manual_grant",
        idempotent: false,
        ...override,
      }),
      error: null,
    });

    await expect(
      grantOrganizationAccess({ organizationId: ORG_ID, reason: "restore free access" })
    ).rejects.toBeInstanceOf(OperationalError);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("revokes active free access to pending with no access", async () => {
    const admin = mockRpc({
      data: entitlementSuccess({
        action: "revoke_grant",
        status: "pending",
        access_source: "none",
        idempotent: false,
      }),
      error: null,
    });

    const result = await revokeOrganizationAccess({
      organizationId: ORG_ID,
      reason: "  end free access  ",
      actorUserId: OTHER_ID,
    });

    expect(result).toEqual({
      ok: true,
      data: {
        organizationId: ORG_ID,
        action: "revoke_grant",
        status: "pending",
        accessSource: "none",
        idempotent: false,
      },
    });
    expect(admin.rpc).toHaveBeenCalledWith("mutate_organization_entitlement", {
      p_organization_id: ORG_ID,
      p_action: "revoke_grant",
      p_actor_type: "platform_admin",
      p_actor_user_id: ADMIN_ID,
      p_reason: "end free access",
    });
    expect(revalidatePath).toHaveBeenCalledWith(`/admin/organizations/${ORG_ID}`);
    expect(revalidatePath).toHaveBeenCalledWith("/admin/audit");
  });

  it("revokes a suspended grant without changing the suspension", async () => {
    mockRpc({
      data: entitlementSuccess({
        action: "revoke_grant",
        status: "suspended",
        access_source: "none",
        idempotent: false,
      }),
      error: null,
    });

    const result = await revokeOrganizationAccess({
      organizationId: ORG_ID,
      reason: "end free access",
    });

    expect(result).toMatchObject({
      ok: true,
      data: { status: "suspended", accessSource: "none", idempotent: false },
    });
  });

  it.each([
    {
      source: "pilot_free",
      rpcMessage: "revoke_grant requires manual_grant/trial/paid source",
    },
    {
      source: "none",
      rpcMessage: "revoke_grant requires manual_grant/trial/paid source",
    },
  ])(
    "maps a revoke rejection for source $source",
    async ({ source, rpcMessage }) => {
      const admin = mockRpc({
        data: {
          ok: false,
          error: {
            code: "REJECT",
            message: rpcMessage,
            details: { access_source: source },
          },
        },
        error: null,
      });

      const result = await revokeOrganizationAccess({
        organizationId: ORG_ID,
        reason: "end free access",
      });

      expect(result).toEqual({
        ok: false,
        error: {
          code: "INVALID_STATE",
          message: "This organization does not have free access that can be revoked.",
        },
      });
      expect(JSON.stringify(result)).not.toContain(rpcMessage);
      expect(JSON.stringify(result)).not.toContain(source);
      expect(admin.rpc).toHaveBeenCalledTimes(1);
      expect(admin.rpc).toHaveBeenCalledWith(
        "mutate_organization_entitlement",
        expect.objectContaining({ p_action: "revoke_grant" })
      );
      expect(JSON.stringify(admin.rpc.mock.calls)).not.toContain("revoke_pilot");
      expect(revalidatePath).not.toHaveBeenCalled();
    }
  );

  it("rejects a revoke payload with idempotent true", async () => {
    mockRpc({
      data: entitlementSuccess({
        action: "revoke_grant",
        status: "pending",
        access_source: "none",
        idempotent: true,
      }),
      error: null,
    });

    await expect(
      revokeOrganizationAccess({ organizationId: ORG_ID, reason: "end free access" })
    ).rejects.toBeInstanceOf(OperationalError);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it.each([
    ["status", { status: "active" }],
    ["source", { access_source: "manual_grant" }],
    ["organization", { organization_id: OTHER_ID }],
  ])("rejects a revoke payload with an invalid %s", async (_label, override) => {
    mockRpc({
      data: entitlementSuccess({
        action: "revoke_grant",
        status: "pending",
        access_source: "none",
        idempotent: false,
        ...override,
      }),
      error: null,
    });

    await expect(
      revokeOrganizationAccess({ organizationId: ORG_ID, reason: "end free access" })
    ).rejects.toBeInstanceOf(OperationalError);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it.each(["", "   ", "\n\t"])(
    "rejects a blank grant or revoke reason before the RPC (%j)",
    async (reason) => {
      const admin = mockRpc({ data: null, error: null });

      await expect(
        grantOrganizationAccess({ organizationId: ORG_ID, reason })
      ).rejects.toBeInstanceOf(ValidationError);
      await expect(
        revokeOrganizationAccess({ organizationId: ORG_ID, reason })
      ).rejects.toBeInstanceOf(ValidationError);

      expect(createAdminClient).not.toHaveBeenCalled();
      expect(admin.rpc).not.toHaveBeenCalled();
      expect(revalidatePath).not.toHaveBeenCalled();
    }
  );

  it("rejects a grant reason longer than 500 characters before the RPC", async () => {
    const admin = mockRpc({ data: null, error: null });

    await expect(
      grantOrganizationAccess({ organizationId: ORG_ID, reason: "a".repeat(501) })
    ).rejects.toBeInstanceOf(ValidationError);
    expect(createAdminClient).not.toHaveBeenCalled();
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  it("does not create an admin client for grant without a session", async () => {
    requirePlatformAdmin.mockRejectedValue(new AuthenticationError());

    await expect(
      grantOrganizationAccess({ organizationId: ORG_ID, reason: "restore free access" })
    ).rejects.toBeInstanceOf(AuthenticationError);
    expect(createAdminClient).not.toHaveBeenCalled();
  });

  it("does not create an admin client for revoke by a non-admin", async () => {
    requirePlatformAdmin.mockRejectedValue(new AuthorizationError());

    await expect(
      revokeOrganizationAccess({ organizationId: ORG_ID, reason: "end free access" })
    ).rejects.toBeInstanceOf(AuthorizationError);
    expect(createAdminClient).not.toHaveBeenCalled();
  });

  it("does not revalidate when the RPC payload does not match the request", async () => {
    mockRpc({
      data: {
        ...successPayload({
          action: "suspend",
          status: "suspended",
          accessSource: "manual_grant",
        }),
        action: "grant_manual",
      },
      error: null,
    });

    await expect(
      suspendOrganizationAccess({ organizationId: ORG_ID, reason: "ops hold" })
    ).rejects.toBeInstanceOf(OperationalError);

    expect(revalidatePath).not.toHaveBeenCalled();
  });
});

describe("organization access module boundaries", () => {
  it("authorizes before the admin client and does not call revoke_pilot", () => {
    const source = readFileSync(
      resolve(process.cwd(), "src/modules/platform-admin/organization-access.ts"),
      "utf8"
    );

    expect(source.indexOf("await requirePlatformAdmin()")).toBeLessThan(
      source.indexOf("createAdminClient()")
    );
    expect(source).toContain('p_actor_type: "platform_admin"');
    expect(source).toContain("mutate_organization_entitlement");
    expect(source).toContain('revalidatePath("/admin/audit")');
    expect(source).toContain("grant_manual");
    expect(source).toContain("revoke_grant");
    expect(source).not.toContain("revoke_pilot");
    expect(source).not.toContain(".insert(");
    expect(source).not.toContain(".update(");
    expect(source).not.toContain(".delete(");
    expect(source).not.toContain(".from(");
    expect(source).not.toContain("requireOrgMembership");
  });
});
