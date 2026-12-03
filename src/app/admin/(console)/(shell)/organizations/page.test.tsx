import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthenticationError, AuthorizationError } from "@/lib/errors";

const { redirectMock } = vi.hoisted(() => ({
  redirectMock: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
}));
const requirePlatformAdmin = vi.fn();

vi.mock("next/navigation", () => ({
  redirect: (url: string) => redirectMock(url),
  usePathname: () => "/admin/organizations",
}));

vi.mock("@/modules/platform-admin/require-platform-admin", () => ({
  requirePlatformAdmin: () => requirePlatformAdmin(),
}));

vi.mock("@/modules/auth/actions", () => ({
  signOutAction: vi.fn(),
}));

import AdminConsoleLayout from "@/app/admin/(console)/(shell)/layout";
import AdminOrganizationsPage from "@/app/admin/(console)/(shell)/organizations/page";

describe("platform admin organizations placeholder", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("tells a platform admin that organization management is later", async () => {
    requirePlatformAdmin.mockResolvedValue({
      userId: "11111111-1111-4111-8111-111111111111",
      email: "admin@example.com",
      displayName: "Platform Owner",
    });

    render(
      await AdminConsoleLayout({ children: await AdminOrganizationsPage() })
    );

    expect(screen.getByRole("heading", { name: "Organizations" })).toBeInTheDocument();
    expect(
      screen.getByText(
        "Coming in a later phase. Organization management is not available yet, and this page does not list companies."
      )
    ).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByText("11111111-1111-4111-8111-111111111111")).not.toBeInTheDocument();
    expect(redirectMock).not.toHaveBeenCalled();
  });

  it("sends a non-admin to bootstrap", async () => {
    requirePlatformAdmin.mockRejectedValue(new AuthorizationError());

    await expect(AdminOrganizationsPage()).rejects.toThrow(
      "REDIRECT:/admin/bootstrap"
    );
  });

  it("sends an anonymous session to login", async () => {
    requirePlatformAdmin.mockRejectedValue(new AuthenticationError());

    await expect(AdminOrganizationsPage()).rejects.toThrow(
      "REDIRECT:/login?redirect=/admin/organizations"
    );
  });
});
