import { beforeEach, describe, expect, it, vi } from "vitest";

const redirectMock = vi.fn();
const getCurrentProfile = vi.fn();
const getUserOrganizations = vi.fn();
const getCurrentOrganization = vi.fn();
const isCurrentUserPlatformAdmin = vi.fn();

vi.mock("next/navigation", () => ({
  redirect: (url: string) => redirectMock(url),
  usePathname: () => "/dashboard",
  useRouter: () => ({ refresh: vi.fn() }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: {
      getUser: vi.fn(async () => ({
        data: {
          user: {
            id: "user-1",
            email_confirmed_at: "2026-12-01T00:00:00.000Z",
          },
        },
      })),
    },
  })),
}));

vi.mock("@/modules/auth/queries", () => ({
  getCurrentProfile: () => getCurrentProfile(),
  getUserOrganizations: () => getUserOrganizations(),
  getCurrentOrganization: (...args: unknown[]) => getCurrentOrganization(...args),
}));

vi.mock("@/modules/platform-admin/dashboard-shortcut", () => ({
  isCurrentUserPlatformAdmin: () => isCurrentUserPlatformAdmin(),
}));

vi.mock("@/modules/auth/actions", () => ({
  signOutAction: vi.fn(),
}));

vi.mock("@/modules/organizations/actions", () => ({
  setCurrentOrganizationAction: vi.fn(),
}));

import { render, screen } from "@testing-library/react";
import DashboardLayout from "@/app/(dashboard)/layout";

const profile = {
  id: "00000000-0000-4000-8000-000000000001",
  display_name: "Agent User",
  avatar_url: null,
  created_at: "2026-08-20T00:00:00Z",
  updated_at: "2026-08-20T00:00:00Z",
};

describe("dashboard layout platform shortcut", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getCurrentProfile.mockResolvedValue(profile);
    getUserOrganizations.mockResolvedValue([]);
    getCurrentOrganization.mockResolvedValue(null);
  });

  it("passes a platform admin through to the shell", async () => {
    isCurrentUserPlatformAdmin.mockResolvedValue(true);

    render(await DashboardLayout({ children: <div>content</div> }));

    expect(screen.getByRole("link", { name: "Platform Admin" })).toHaveAttribute(
      "href",
      "/admin"
    );
  });

  it("hides the shortcut when the server says the user is not a platform admin", async () => {
    isCurrentUserPlatformAdmin.mockResolvedValue(false);

    render(await DashboardLayout({ children: <div>content</div> }));

    expect(screen.getByRole("link", { name: "Overview" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Platform Admin" })).not.toBeInTheDocument();
    expect(redirectMock).not.toHaveBeenCalled();
  });
});
