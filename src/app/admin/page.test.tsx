import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthenticationError, AuthorizationError } from "@/lib/errors";

const { redirectMock } = vi.hoisted(() => ({
  redirectMock: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
}));
const requirePlatformAdmin = vi.fn();
const requireOrgMembership = vi.fn();
const requireOrgRole = vi.fn();

vi.mock("next/navigation", () => ({
  redirect: (url: string) => redirectMock(url),
}));

vi.mock("@/modules/platform-admin/require-platform-admin", () => ({
  requirePlatformAdmin: () => requirePlatformAdmin(),
}));

vi.mock("@/modules/organizations/queries", () => ({
  requireOrgMembership: (...args: unknown[]) => requireOrgMembership(...args),
  requireOrgRole: (...args: unknown[]) => requireOrgRole(...args),
}));

import AdminHomePage from "@/app/admin/page";

describe("platform admin home", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows the protected page for an existing platform admin", async () => {
    requirePlatformAdmin.mockResolvedValue({ userId: "admin-1" });

    render(await AdminHomePage());

    expect(
      screen.getByText("Platform administration is available for this session.")
    ).toBeInTheDocument();
    expect(requireOrgMembership).not.toHaveBeenCalled();
    expect(requireOrgRole).not.toHaveBeenCalled();
    expect(redirectMock).not.toHaveBeenCalled();
  });

  it("does not treat an organization role as platform-admin access", async () => {
    requirePlatformAdmin.mockRejectedValue(new AuthorizationError());

    await expect(AdminHomePage()).rejects.toThrow("REDIRECT:/admin/bootstrap");
    expect(requireOrgRole).not.toHaveBeenCalled();
    expect(requireOrgMembership).not.toHaveBeenCalled();
  });

  it("sends an anonymous session to login", async () => {
    requirePlatformAdmin.mockRejectedValue(new AuthenticationError());

    await expect(AdminHomePage()).rejects.toThrow(
      "REDIRECT:/login?redirect=/admin"
    );
  });

  it("does not send an unexpected database error to the bootstrap page", async () => {
    const databaseError = new Error(
      "relation platform_admins does not exist"
    );
    requirePlatformAdmin.mockRejectedValue(databaseError);

    await expect(AdminHomePage()).rejects.toBe(databaseError);
    expect(redirectMock).not.toHaveBeenCalled();
  });
});
