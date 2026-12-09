import { beforeEach, describe, expect, it, vi } from "vitest";
import { OperationalError } from "@/lib/errors";
import type { OrganizationWithRole } from "@/lib/db/types";

const redirectMock = vi.fn();
const getCurrentProfile = vi.fn();
const getUserOrganizations = vi.fn();
const getOrganizationResolution = vi.fn();
const getCurrentOrganization = vi.fn();
const isCurrentUserPlatformAdmin = vi.fn();

vi.mock("next/navigation", () => ({
  redirect: (url: string) => redirectMock(url),
  unstable_rethrow: () => undefined,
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
  getOrganizationResolution: (...args: unknown[]) => getOrganizationResolution(...args),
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

import { cleanup, render, screen } from "@testing-library/react";
import DashboardLayout from "@/app/(dashboard)/layout";
import DashboardPage from "@/app/(dashboard)/dashboard/page";

const profile = {
  id: "00000000-0000-4000-8000-000000000001",
  display_name: "Agent User",
  avatar_url: null,
  created_at: "2026-08-20T00:00:00Z",
  updated_at: "2026-08-20T00:00:00Z",
};

const organization: OrganizationWithRole = {
  id: "aaaaaaaa-0000-4000-8000-000000000001",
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
  role: "agent",
};

describe("dashboard layout platform shortcut", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getCurrentProfile.mockResolvedValue(profile);
    getUserOrganizations.mockResolvedValue([]);
    getOrganizationResolution.mockResolvedValue({
      current: null,
      accessible: [],
      accessDenied: false,
    });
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

    expect(screen.queryByRole("link", { name: "Overview" })).not.toBeInTheDocument();
    expect(screen.getByText("Agent User")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Platform Admin" })).not.toBeInTheDocument();
    expect(redirectMock).not.toHaveBeenCalled();
  });

  it("renders the workspace when the current organization is allowed", async () => {
    isCurrentUserPlatformAdmin.mockResolvedValue(false);
    getUserOrganizations.mockResolvedValue([organization]);
    getOrganizationResolution.mockResolvedValue({
      current: organization,
      accessible: [organization],
      accessDenied: false,
    });

    render(await DashboardLayout({ children: <div>content</div> }));

    expect(screen.getByText("content")).toBeInTheDocument();
    expect(screen.getAllByText("Acme Realty").length).toBeGreaterThan(0);
    expect(screen.getAllByRole("link", { name: "Overview" }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("link", { name: "Leads" }).length).toBeGreaterThan(0);
    expect(getOrganizationResolution).toHaveBeenCalledWith([organization]);
  });

  it("does not render a company workspace when the membership query is empty", async () => {
    const hiddenMembership = {
      current: null,
      accessible: [],
      accessDenied: false,
    };

    isCurrentUserPlatformAdmin.mockResolvedValue(false);
    getUserOrganizations.mockResolvedValue([]);
    getCurrentOrganization.mockResolvedValue(null);
    getOrganizationResolution.mockResolvedValue(hiddenMembership);

    render(await DashboardLayout({ children: await DashboardPage() }));

    expect(getOrganizationResolution).toHaveBeenCalledWith([]);
    expect(screen.queryByText("Acme Realty")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Lead pipeline" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Recent leads" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Recent conversations" })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Workspace" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Platform Admin" })).not.toBeInTheDocument();
    expect(screen.getByText("No organization found. Please contact support.")).toBeInTheDocument();

    cleanup();
    isCurrentUserPlatformAdmin.mockResolvedValue(true);
    render(await DashboardLayout({ children: await DashboardPage() }));

    expect(screen.getByRole("link", { name: "Platform Admin" })).toHaveAttribute(
      "href",
      "/admin"
    );
    expect(screen.queryByText("Acme Realty")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Lead pipeline" })).not.toBeInTheDocument();
  });

  it("shows the access-denied message when no accessible organization exists", async () => {
    isCurrentUserPlatformAdmin.mockResolvedValue(false);
    getUserOrganizations.mockResolvedValue([organization]);
    getOrganizationResolution.mockResolvedValue({
      current: null,
      accessible: [],
      accessDenied: true,
    });

    render(await DashboardLayout({ children: <div>content</div> }));

    expect(screen.queryByText("content")).not.toBeInTheDocument();
    expect(screen.queryByText("Acme Realty")).not.toBeInTheDocument();
    expect(
      screen.getByText("You do not have access to this organization.")
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Overview" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Leads" })).not.toBeInTheDocument();
    expect(screen.getByText("Agent User")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
    expect(getOrganizationResolution).toHaveBeenCalledWith([organization]);
  });

  it("does not render the workspace when the entitlement lookup fails", async () => {
    isCurrentUserPlatformAdmin.mockResolvedValue(false);
    getUserOrganizations.mockResolvedValue([organization]);
    getOrganizationResolution.mockRejectedValue(new OperationalError());

    await expect(
      DashboardLayout({ children: <div>content</div> })
    ).rejects.toBeInstanceOf(OperationalError);
  });
});
