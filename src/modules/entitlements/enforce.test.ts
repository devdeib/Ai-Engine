import { beforeEach, describe, expect, it, vi } from "vitest";
import { OperationalError, TenantAccessError } from "@/lib/errors";

const createAdminClient = vi.fn();
const loggerError = vi.fn();

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => createAdminClient(),
}));

vi.mock("@/lib/logger", () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: (...args: unknown[]) => loggerError(...args),
  },
}));

import {
  assertOrganizationEntitlement,
  organizationEntitlementAllowsAccess,
} from "@/modules/entitlements/enforce";

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";

function organizationId(suffix: string): string {
  return `aaaaaaaa-0000-4000-8000-${suffix.padStart(12, "0")}`;
}

function adminClient(input: {
  organization?: { id: string; deleted_at: string | null } | null;
  organizationError?: { code?: string; message?: string } | null;
  entitlement?: { status: string; access_source: string } | null;
  entitlementError?: { code?: string; message?: string } | null;
  explode?: Error;
}) {
  const selects: string[] = [];
  const client = {
    selects,
    from: vi.fn((table: string) => {
      if (input.explode) {
        throw input.explode;
      }
      const result =
        table === "organizations"
          ? {
              data: input.organization === undefined ? { id: ORG, deleted_at: null } : input.organization,
              error: input.organizationError ?? null,
            }
          : {
              data:
                input.entitlement === undefined
                  ? { status: "active", access_source: "manual_grant" }
                  : input.entitlement,
              error: input.entitlementError ?? null,
            };
      return {
        select: vi.fn((columns: string) => {
          selects.push(columns);
          return {
            eq: vi.fn(() => ({
              maybeSingle: vi.fn(async () => result),
            })),
          };
        }),
      };
    }),
  };
  createAdminClient.mockReturnValue(client);
  return client;
}

describe("organization entitlement access policy", () => {
  it("allows an active organization with a free-access source", () => {
    for (const accessSource of ["pilot_free", "manual_grant", "trial", "paid"]) {
      expect(
        organizationEntitlementAllowsAccess({
          deletedAt: null,
          status: "active",
          accessSource,
        })
      ).toBe(true);
    }
  });

  it("denies suspended, pending, expired, missing, and invalid sources", () => {
    expect(
      organizationEntitlementAllowsAccess({
        deletedAt: null,
        status: "suspended",
        accessSource: "manual_grant",
      })
    ).toBe(false);
    expect(
      organizationEntitlementAllowsAccess({
        deletedAt: null,
        status: "pending",
        accessSource: "manual_grant",
      })
    ).toBe(false);
    expect(
      organizationEntitlementAllowsAccess({
        deletedAt: null,
        status: "expired",
        accessSource: "paid",
      })
    ).toBe(false);
    expect(
      organizationEntitlementAllowsAccess({
        deletedAt: null,
        status: null,
        accessSource: null,
      })
    ).toBe(false);
    expect(
      organizationEntitlementAllowsAccess({
        deletedAt: null,
        status: "active",
        accessSource: "none",
      })
    ).toBe(false);
    expect(
      organizationEntitlementAllowsAccess({
        deletedAt: null,
        status: "active",
        accessSource: "comped",
      })
    ).toBe(false);
  });

  it("denies a soft-deleted organization even when the entitlement is active", () => {
    expect(
      organizationEntitlementAllowsAccess({
        deletedAt: "2026-12-03T00:00:00.000Z",
        status: "active",
        accessSource: "manual_grant",
      })
    ).toBe(false);
  });
});

describe("assertOrganizationEntitlement", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("allows an active organization and reads only access fields", async () => {
    const id = organizationId("1");
    const client = adminClient({
      organization: { id, deleted_at: null },
      entitlement: { status: "active", access_source: "manual_grant" },
    });

    await expect(assertOrganizationEntitlement(id)).resolves.toBeUndefined();
    expect(client.selects).toEqual(["id, deleted_at", "status, access_source"]);
  });

  it.each([
    ["suspended", "2"],
    ["pending", "3"],
    ["expired", "4"],
  ] as const)("denies status %s", async (status, suffix) => {
    const id = organizationId(suffix);
    adminClient({
      organization: { id, deleted_at: null },
      entitlement: { status, access_source: "manual_grant" },
    });

    await expect(assertOrganizationEntitlement(id)).rejects.toBeInstanceOf(
      TenantAccessError
    );
  });

  it("denies a missing entitlement row", async () => {
    const id = organizationId("5");
    adminClient({
      organization: { id, deleted_at: null },
      entitlement: null,
    });

    await expect(assertOrganizationEntitlement(id)).rejects.toBeInstanceOf(
      TenantAccessError
    );
  });

  it("denies an invalid access source", async () => {
    const id = organizationId("6");
    adminClient({
      organization: { id, deleted_at: null },
      entitlement: { status: "active", access_source: "none" },
    });

    await expect(assertOrganizationEntitlement(id)).rejects.toBeInstanceOf(
      TenantAccessError
    );
  });

  it("denies a soft-deleted organization", async () => {
    const id = organizationId("7");
    adminClient({
      organization: { id, deleted_at: "2026-12-03T00:00:00.000Z" },
      entitlement: { status: "active", access_source: "pilot_free" },
    });

    await expect(assertOrganizationEntitlement(id)).rejects.toBeInstanceOf(
      TenantAccessError
    );
  });

  it("denies a missing organization", async () => {
    const id = organizationId("8");
    adminClient({
      organization: null,
      entitlement: { status: "active", access_source: "paid" },
    });

    await expect(assertOrganizationEntitlement(id)).rejects.toBeInstanceOf(
      TenantAccessError
    );
  });

  it("fails closed on a database error without leaking the raw message", async () => {
    const id = organizationId("9");
    adminClient({
      organizationError: {
        code: "57014",
        message: "password=secret statement timeout",
      },
    });

    await expect(assertOrganizationEntitlement(id)).rejects.toMatchObject({
      name: "OperationalError",
      message: "The service is temporarily unavailable. Try again later.",
    });
    await expect(assertOrganizationEntitlement(id)).rejects.not.toBeInstanceOf(
      TenantAccessError
    );
    expect(JSON.stringify(loggerError.mock.calls)).not.toContain("password=secret");
    expect(loggerError).toHaveBeenCalledWith(
      "Organization entitlement lookup failed",
      expect.objectContaining({ code: "57014" })
    );
  });

  it("fails closed when the service client throws", async () => {
    const id = organizationId("10");
    adminClient({
      explode: new Error("connect ECONNREFUSED password=secret"),
    });

    await expect(assertOrganizationEntitlement(id)).rejects.toBeInstanceOf(
      OperationalError
    );
    expect(JSON.stringify(loggerError.mock.calls)).not.toContain("password=secret");
  });

  it("does not query when the organization id is not a uuid", async () => {
    await expect(assertOrganizationEntitlement("org-a")).rejects.toBeInstanceOf(
      TenantAccessError
    );
    expect(createAdminClient).not.toHaveBeenCalled();
  });
});
