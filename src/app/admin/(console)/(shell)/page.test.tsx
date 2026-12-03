import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthenticationError, AuthorizationError, OperationalError } from "@/lib/errors";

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
  usePathname: () => "/admin",
}));

vi.mock("@/modules/platform-admin/require-platform-admin", () => ({
  requirePlatformAdmin: () => requirePlatformAdmin(),
}));

vi.mock("@/modules/organizations/queries", () => ({
  requireOrgMembership: (...args: unknown[]) => requireOrgMembership(...args),
  requireOrgRole: (...args: unknown[]) => requireOrgRole(...args),
}));

vi.mock("@/modules/auth/actions", () => ({
  signOutAction: vi.fn(),
}));

import AdminConsoleLayout from "@/app/admin/(console)/(shell)/layout";
import AdminHomePage from "@/app/admin/(console)/(shell)/page";

const ADMIN_ID = "11111111-1111-4111-8111-111111111111";

describe("platform admin overview", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows the shell and session identity for a platform admin", async () => {
    requirePlatformAdmin.mockResolvedValue({
      userId: ADMIN_ID,
      email: "admin@example.com",
      displayName: "Platform Owner",
    });

    render(await AdminConsoleLayout({ children: await AdminHomePage() }));

    expect(
      screen.getByRole("heading", { name: "Platform Overview" })
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "This is the central ZEUS platform administration area. It is separate from a company workspace and is available only to platform administrators."
      )
    ).toBeInTheDocument();
    expect(screen.getByText("admin@example.com")).toBeInTheDocument();
    expect(screen.getAllByText("Platform Owner").length).toBeGreaterThan(0);
    expect(
      screen.getByText(
        "Organization management and audit monitoring will be introduced in later phases."
      )
    ).toBeInTheDocument();
    expect(screen.queryByText(ADMIN_ID)).not.toBeInTheDocument();
    expect(screen.queryByText(/total organizations/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/\b\d+\b/)).not.toBeInTheDocument();
    expect(requireOrgMembership).not.toHaveBeenCalled();
    expect(requireOrgRole).not.toHaveBeenCalled();
    expect(redirectMock).not.toHaveBeenCalled();
  });

  it("identifies a session that has an email and no display name", async () => {
    requirePlatformAdmin.mockResolvedValue({
      userId: ADMIN_ID,
      email: "admin@example.com",
      displayName: null,
    });

    render(await AdminHomePage());

    expect(screen.getByText("admin@example.com")).toBeInTheDocument();
    expect(screen.queryByText(ADMIN_ID)).not.toBeInTheDocument();
    expect(screen.queryByText("Name")).not.toBeInTheDocument();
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

  it("does not send a database lookup failure to the bootstrap page", async () => {
    const failure = new OperationalError(
      "Platform administration is temporarily unavailable."
    );
    requirePlatformAdmin.mockRejectedValue(failure);

    await expect(AdminHomePage()).rejects.toBe(failure);
    expect(redirectMock).not.toHaveBeenCalled();
    expect(failure.message).not.toMatch(/postgres|permission denied|service_role/i);
  });

  it("does not send an unexpected database error to the bootstrap page", async () => {
    const databaseError = new Error("relation platform_admins does not exist");
    requirePlatformAdmin.mockRejectedValue(databaseError);

    await expect(AdminHomePage()).rejects.toBe(databaseError);
    expect(redirectMock).not.toHaveBeenCalled();
  });
});
