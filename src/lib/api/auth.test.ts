import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { TenantAccessError } from "@/lib/errors";

const getUser = vi.fn();
const requireOrgMembership = vi.fn();
const assertOrganizationEntitlement = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser },
  })),
}));

vi.mock("@/modules/organizations/queries", () => ({
  requireOrgMembership: (...args: unknown[]) => requireOrgMembership(...args),
}));

vi.mock("@/modules/entitlements/enforce", () => ({
  assertOrganizationEntitlement: (...args: unknown[]) =>
    assertOrganizationEntitlement(...args),
}));

import { getOrgContext } from "@/lib/api/auth";

const ORG_A = "aaaaaaaa-0000-4000-8000-000000000001";
const ORG_B = "bbbbbbbb-0000-4000-8000-000000000002";
const USER_ID = "11111111-1111-4111-8111-111111111111";

function request(): NextRequest {
  return new NextRequest("http://localhost:3000/api/v1/organizations/" + ORG_A + "/leads");
}

describe("getOrgContext entitlement boundary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getUser.mockResolvedValue({
      data: { user: { id: USER_ID, email: "agent@example.com" } },
    });
    requireOrgMembership.mockResolvedValue({
      organization_id: ORG_A,
      user_id: USER_ID,
      role: "agent",
    });
    assertOrganizationEntitlement.mockResolvedValue(undefined);
  });

  it("allows an active member organization", async () => {
    const context = await getOrgContext(request(), ORG_A);

    expect(context.organizationId).toBe(ORG_A);
    expect(context.user.id).toBe(USER_ID);
    expect(requireOrgMembership).toHaveBeenCalledWith(ORG_A, USER_ID);
    expect(assertOrganizationEntitlement).toHaveBeenCalledWith(ORG_A);
  });

  it("requires membership before entitlement and denies another tenant", async () => {
    requireOrgMembership.mockRejectedValue(new TenantAccessError());

    await expect(getOrgContext(request(), ORG_B)).rejects.toBeInstanceOf(
      TenantAccessError
    );
    expect(requireOrgMembership).toHaveBeenCalledWith(ORG_B, USER_ID);
    expect(assertOrganizationEntitlement).not.toHaveBeenCalled();
  });

  it("denies a member when the organization entitlement is refused", async () => {
    assertOrganizationEntitlement.mockRejectedValue(new TenantAccessError());

    await expect(getOrgContext(request(), ORG_A)).rejects.toBeInstanceOf(
      TenantAccessError
    );
    expect(requireOrgMembership).toHaveBeenCalled();
  });
});
