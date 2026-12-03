import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthorizationError, OperationalError } from "@/lib/errors";

const requirePlatformAdmin = vi.fn();

vi.mock("@/modules/platform-admin/require-platform-admin", () => ({
  requirePlatformAdmin: () => requirePlatformAdmin(),
}));

import { isCurrentUserPlatformAdmin } from "@/modules/platform-admin/dashboard-shortcut";

describe("isCurrentUserPlatformAdmin", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns true only when requirePlatformAdmin succeeds", async () => {
    requirePlatformAdmin.mockResolvedValue({
      userId: "admin-1",
      email: "admin@example.com",
      displayName: "Ada",
    });

    await expect(isCurrentUserPlatformAdmin()).resolves.toBe(true);
  });

  it("returns false for a confirmed non-admin", async () => {
    requirePlatformAdmin.mockRejectedValue(new AuthorizationError());

    await expect(isCurrentUserPlatformAdmin()).resolves.toBe(false);
  });

  it("fails closed when the platform-admin lookup fails", async () => {
    requirePlatformAdmin.mockRejectedValue(
      new OperationalError("Platform administration is temporarily unavailable.")
    );

    await expect(isCurrentUserPlatformAdmin()).resolves.toBe(false);
  });

  it("fails closed on an unexpected lookup error", async () => {
    requirePlatformAdmin.mockRejectedValue(
      new Error("permission denied for table platform_admins")
    );

    await expect(isCurrentUserPlatformAdmin()).resolves.toBe(false);
  });
});
