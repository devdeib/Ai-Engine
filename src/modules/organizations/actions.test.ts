import { beforeEach, describe, expect, it, vi } from "vitest";
import { OperationalError, TenantAccessError } from "@/lib/errors";
import type { OrganizationWithRole } from "@/lib/db/types";

const getUserOrganizations = vi.fn();
const assertOrganizationEntitlement = vi.fn();
const cookieSet = vi.fn();
const revalidatePath = vi.fn();

vi.mock("next/headers", () => ({
  cookies: async () => ({ set: cookieSet }),
}));

vi.mock("next/cache", () => ({
  revalidatePath: (...args: unknown[]) => revalidatePath(...args),
}));

vi.mock("@/modules/auth/queries", () => ({
  getUserOrganizations: () => getUserOrganizations(),
}));

vi.mock("@/modules/entitlements/enforce", () => ({
  assertOrganizationEntitlement: (...args: unknown[]) =>
    assertOrganizationEntitlement(...args),
}));

import { setCurrentOrganizationAction } from "@/modules/organizations/actions";

const ORG_A = "aaaaaaaa-0000-4000-8000-000000000001";
const ORG_B = "bbbbbbbb-0000-4000-8000-000000000002";

function organization(id: string): OrganizationWithRole {
  return {
    id,
    name: "Acme Realty",
    slug: "acme",
    industry: "real_estate",
    country: "Qatar",
    city: "Doha",
    website: null,
    description: null,
    created_at: "2026-08-20T00:00:00Z",
    updated_at: "2026-08-20T00:00:00Z",
    deleted_at: null,
    role: "owner",
  };
}

describe("setCurrentOrganizationAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getUserOrganizations.mockResolvedValue([organization(ORG_A)]);
    assertOrganizationEntitlement.mockResolvedValue(undefined);
  });

  it("stores the cookie for an allowed active organization", async () => {
    await setCurrentOrganizationAction(ORG_A);

    expect(assertOrganizationEntitlement).toHaveBeenCalledWith(ORG_A);
    expect(cookieSet).toHaveBeenCalled();
    expect(revalidatePath).toHaveBeenCalledWith("/dashboard");
  });

  it("does not read entitlements for an organization the user does not belong to", async () => {
    await setCurrentOrganizationAction(ORG_B);

    expect(assertOrganizationEntitlement).not.toHaveBeenCalled();
    expect(cookieSet).not.toHaveBeenCalled();
  });

  it("does not switch into a denied organization", async () => {
    assertOrganizationEntitlement.mockRejectedValue(new TenantAccessError());

    await setCurrentOrganizationAction(ORG_A);

    expect(cookieSet).not.toHaveBeenCalled();
  });

  it("does not switch when the entitlement lookup fails", async () => {
    assertOrganizationEntitlement.mockRejectedValue(new OperationalError());

    await expect(setCurrentOrganizationAction(ORG_A)).rejects.toBeInstanceOf(
      OperationalError
    );
    expect(cookieSet).not.toHaveBeenCalled();
  });
});
