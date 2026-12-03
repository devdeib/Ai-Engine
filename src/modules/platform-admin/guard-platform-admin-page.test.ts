import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthenticationError, AuthorizationError, OperationalError } from "@/lib/errors";

const { redirectMock } = vi.hoisted(() => ({
  redirectMock: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
}));
const requirePlatformAdmin = vi.fn();

vi.mock("next/navigation", () => ({
  redirect: (url: string) => redirectMock(url),
}));

vi.mock("@/modules/platform-admin/require-platform-admin", () => ({
  requirePlatformAdmin: () => requirePlatformAdmin(),
}));

import { guardPlatformAdminPage } from "@/modules/platform-admin/guard-platform-admin-page";

describe("guardPlatformAdminPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns the platform admin identity", async () => {
    requirePlatformAdmin.mockResolvedValue({
      userId: "admin-1",
      email: "admin@example.com",
      displayName: "Platform Owner",
    });

    await expect(guardPlatformAdminPage("/admin")).resolves.toEqual({
      userId: "admin-1",
      email: "admin@example.com",
      displayName: "Platform Owner",
    });
    expect(redirectMock).not.toHaveBeenCalled();
  });

  it("sends an anonymous session to login", async () => {
    requirePlatformAdmin.mockRejectedValue(new AuthenticationError());

    await expect(guardPlatformAdminPage("/admin/organizations")).rejects.toThrow(
      "REDIRECT:/login?redirect=/admin/organizations"
    );
  });

  it("sends a non-admin to bootstrap", async () => {
    requirePlatformAdmin.mockRejectedValue(new AuthorizationError());

    await expect(guardPlatformAdminPage("/admin/audit")).rejects.toThrow(
      "REDIRECT:/admin/bootstrap"
    );
  });

  it("rethrows an operational error without redirecting", async () => {
    const failure = new OperationalError(
      "Platform administration is temporarily unavailable."
    );
    requirePlatformAdmin.mockRejectedValue(failure);

    await expect(guardPlatformAdminPage("/admin")).rejects.toBe(failure);
    expect(redirectMock).not.toHaveBeenCalled();
  });

  it("does not use an external return path", async () => {
    requirePlatformAdmin.mockRejectedValue(new AuthenticationError());

    await expect(
      guardPlatformAdminPage("https://evil.example/phish")
    ).rejects.toThrow("REDIRECT:/login?redirect=/admin");
  });
});
