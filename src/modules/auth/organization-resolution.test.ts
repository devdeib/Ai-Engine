import { beforeEach, describe, expect, it, vi } from "vitest";
import { OperationalError, TenantAccessError } from "@/lib/errors";
import type { OrganizationWithRole } from "@/lib/db/types";

const cookieJar = vi.hoisted(() => ({ value: null as string | null }));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === "zeus_organization_id" && cookieJar.value
        ? { value: cookieJar.value }
        : undefined,
  }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: vi.fn(),
}));

vi.mock("@/lib/logger", () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock("@/modules/entitlements/enforce", async () => {
  const actual = await vi.importActual<
    typeof import("@/modules/entitlements/enforce")
  >("@/modules/entitlements/enforce");
  return {
    ...actual,
    assertOrganizationEntitlement: vi.fn(),
  };
});

import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import {
  assertOrganizationEntitlement,
  organizationEntitlementAllowsAccess,
} from "@/modules/entitlements/enforce";
import {
  getCurrentOrganization,
  getOrganizationResolution,
  getUserOrganizations,
} from "@/modules/auth/queries";

const ACTIVE = "aaaaaaaa-0000-4000-8000-000000000001";
const SUSPENDED = "bbbbbbbb-0000-4000-8000-000000000002";
const PENDING = "cccccccc-0000-4000-8000-000000000003";
const EXPIRED = "dddddddd-0000-4000-8000-000000000004";
const DELETED = "eeeeeeee-0000-4000-8000-000000000005";
const NO_ACCESS = "ffffffff-0000-4000-8000-000000000006";
const FORGED = "99999999-9999-4999-8999-999999999999";

const facts: Record<
  string,
  { deletedAt: string | null; status: string | null; accessSource: string | null }
> = {
  [ACTIVE]: { deletedAt: null, status: "active", accessSource: "manual_grant" },
  [SUSPENDED]: { deletedAt: null, status: "suspended", accessSource: "manual_grant" },
  [PENDING]: { deletedAt: null, status: "pending", accessSource: "manual_grant" },
  [EXPIRED]: { deletedAt: null, status: "expired", accessSource: "paid" },
  [DELETED]: {
    deletedAt: "2026-12-03T00:00:00.000Z",
    status: "active",
    accessSource: "pilot_free",
  },
  [NO_ACCESS]: { deletedAt: null, status: "active", accessSource: "none" },
};

function organization(id: string, name: string, createdAt: string): OrganizationWithRole {
  return {
    id,
    name,
    slug: id,
    industry: "real_estate",
    country: "Qatar",
    city: "Doha",
    website: null,
    description: null,
    created_at: createdAt,
    updated_at: createdAt,
    deleted_at: facts[id]?.deletedAt ?? null,
    role: "owner",
  };
}

describe("dashboard organization resolution", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    cookieJar.value = null;
    vi.mocked(assertOrganizationEntitlement).mockImplementation(async (organizationId) => {
      const fact = facts[organizationId];
      if (!fact || !organizationEntitlementAllowsAccess(fact)) {
        throw new TenantAccessError();
      }
    });
  });

  it("returns an active organization", async () => {
    const active = organization(ACTIVE, "Acme Realty", "2026-08-20T00:00:00Z");

    await expect(getCurrentOrganization([active])).resolves.toEqual(active);
    expect(assertOrganizationEntitlement).toHaveBeenCalledWith(ACTIVE);
  });

  it("returns no context when the only organization is suspended", async () => {
    const suspended = organization(SUSPENDED, "Suspended Realty", "2026-08-20T00:00:00Z");

    const resolution = await getOrganizationResolution([suspended]);

    expect(resolution.current).toBeNull();
    expect(resolution.accessible).toEqual([]);
    expect(resolution.accessDenied).toBe(true);
    expect(assertOrganizationEntitlement).toHaveBeenCalledWith(SUSPENDED);
  });

  it("keeps an active organization when another organization is suspended", async () => {
    const suspended = organization(SUSPENDED, "Suspended Realty", "2026-03-01T00:00:00Z");
    const active = organization(ACTIVE, "Acme Realty", "2026-01-01T00:00:00Z");
    cookieJar.value = SUSPENDED;

    const resolution = await getOrganizationResolution([suspended, active]);

    expect(resolution.current).toEqual(active);
    expect(resolution.accessible).toEqual([active]);
    expect(resolution.accessDenied).toBe(false);
    expect(assertOrganizationEntitlement).toHaveBeenCalledWith(SUSPENDED);
    expect(assertOrganizationEntitlement).toHaveBeenCalledWith(ACTIVE);
  });

  it.each([
    ["a pending organization", PENDING],
    ["an expired organization", EXPIRED],
    ["a deleted organization", DELETED],
    ["an organization with no access source", NO_ACCESS],
  ] as const)("does not resolve %s", async (_label, id) => {
    const denied = organization(id, "Denied Realty", "2026-08-20T00:00:00Z");

    const resolution = await getOrganizationResolution([denied]);

    expect(resolution.current).toBeNull();
    expect(resolution.accessible).toEqual([]);
    expect(resolution.accessDenied).toBe(true);
  });

  it("ignores a forged current-organization cookie", async () => {
    const active = organization(ACTIVE, "Acme Realty", "2026-08-20T00:00:00Z");
    cookieJar.value = FORGED;

    await expect(getCurrentOrganization([active])).resolves.toEqual(active);
    expect(assertOrganizationEntitlement).toHaveBeenCalledTimes(1);
    expect(assertOrganizationEntitlement).toHaveBeenCalledWith(ACTIVE);
    expect(assertOrganizationEntitlement).not.toHaveBeenCalledWith(FORGED);
  });

  it("ignores a stale cookie for a suspended organization and selects the active one", async () => {
    const suspended = organization(SUSPENDED, "Vox Real Estate", "2026-09-01T00:00:00Z");
    const active = organization(ACTIVE, "Adeib Bismar's Organization", "2026-01-01T00:00:00Z");
    cookieJar.value = SUSPENDED;

    await expect(getCurrentOrganization([suspended, active])).resolves.toEqual(active);
  });

  it("does not invent a workspace when the membership query returns no rows", async () => {
    const userId = "11111111-1111-4111-8111-111111111111";
    cookieJar.value = FORGED;
    vi.mocked(createClient).mockResolvedValue({
      auth: {
        getUser: async () => ({ data: { user: { id: userId } } }),
      },
      from: () => ({
        select: () => ({
          eq: async () => ({ data: [], error: null }),
        }),
      }),
    } as never);

    const hiddenMembership = {
      current: null,
      accessible: [],
      accessDenied: false,
    };

    await expect(getUserOrganizations()).resolves.toEqual([]);
    await expect(getOrganizationResolution()).resolves.toEqual(hiddenMembership);
    await expect(getOrganizationResolution([])).resolves.toEqual(hiddenMembership);
    expect(assertOrganizationEntitlement).not.toHaveBeenCalled();
    expect(createAdminClient).not.toHaveBeenCalled();
  });

  it("fails closed when the entitlement lookup fails", async () => {
    const active = organization(ACTIVE, "Acme Realty", "2026-08-20T00:00:00Z");
    vi.mocked(assertOrganizationEntitlement).mockRejectedValue(new OperationalError());

    await expect(getOrganizationResolution([active])).rejects.toBeInstanceOf(
      OperationalError
    );
  });
});
