import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthenticationError, AuthorizationError, OperationalError } from "@/lib/errors";
import type { PlatformOrganizationDirectory } from "@/modules/platform-admin/organizations";

const { redirectMock } = vi.hoisted(() => ({
  redirectMock: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
}));
const requirePlatformAdmin = vi.fn();
const listPlatformOrganizations = vi.fn();

vi.mock("next/navigation", () => ({
  redirect: (url: string) => redirectMock(url),
  usePathname: () => "/admin/organizations",
}));

vi.mock("@/modules/platform-admin/require-platform-admin", () => ({
  requirePlatformAdmin: () => requirePlatformAdmin(),
}));

vi.mock("@/modules/platform-admin/organizations", () => ({
  listPlatformOrganizations: (...args: unknown[]) =>
    listPlatformOrganizations(...args),
}));

vi.mock("@/modules/auth/actions", () => ({
  signOutAction: vi.fn(),
}));

import AdminConsoleLayout from "@/app/admin/(console)/(shell)/layout";
import AdminOrganizationsPage from "@/app/admin/(console)/(shell)/organizations/page";

const ORG_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER_ID = "11111111-1111-4111-8111-111111111111";

const directory: PlatformOrganizationDirectory = {
  page: 1,
  pageSize: 20,
  total: 21,
  organizations: [
    {
      id: ORG_ID,
      name: "Northwind Realty",
      industry: "Real estate",
      country: "United Arab Emirates",
      city: "Dubai",
      createdAt: "2026-12-03T00:00:00.000Z",
      updatedAt: "2026-12-03T00:00:00.000Z",
      memberCount: 4,
      owners: [
        {
          displayName: "Ada Lovelace",
          email: "ada@example.com",
          emailConfirmed: true,
          isPrimary: true,
        },
        {
          displayName: null,
          email: null,
          emailConfirmed: false,
          isPrimary: false,
        },
      ],
      additionalOwnerCount: 1,
      entitlementStatus: "suspended",
      accessSource: "manual_grant",
      deleted: false,
      suspended: true,
    },
    {
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      name: "Expired Realty",
      industry: null,
      country: null,
      city: null,
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:00:00.000Z",
      memberCount: 0,
      owners: [],
      additionalOwnerCount: 0,
      entitlementStatus: "expired",
      accessSource: "trial",
      deleted: true,
      suspended: false,
    },
  ],
};

describe("platform admin organizations directory", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requirePlatformAdmin.mockResolvedValue({
      userId: USER_ID,
      email: "admin@example.com",
      displayName: "Platform Admin",
    });
    listPlatformOrganizations.mockResolvedValue(directory);
  });

  it("renders the directory and links each company to its record", async () => {
    render(
      await AdminConsoleLayout({
        children: await AdminOrganizationsPage({
          searchParams: Promise.resolve({ page: "1", pageSize: "20" }),
        }),
      })
    );

    expect(screen.getByRole("heading", { name: "Organizations" })).toBeInTheDocument();
    expect(
      screen.getByText("Central directory of companies using ZEUS. This list is read-only.")
    ).toBeInTheDocument();
    expect(screen.getByText("21 organizations")).toBeInTheDocument();
    expect(screen.getByText("Northwind Realty")).toBeInTheDocument();
    expect(screen.getByText("Ada Lovelace")).toBeInTheDocument();
    expect(screen.getByText("ada@example.com")).toBeInTheDocument();
    expect(screen.getByText("Name unavailable")).toBeInTheDocument();
    expect(screen.getByText("Email unavailable")).toBeInTheDocument();
    expect(screen.getByText("1 other owner")).toBeInTheDocument();
    expect(screen.getByText("Suspended")).toBeInTheDocument();
    expect(screen.getByText("Expired")).toBeInTheDocument();
    expect(screen.getByText("Free access")).toBeInTheDocument();
    expect(screen.getByText("Trial")).toBeInTheDocument();
    expect(screen.getByText("Deleted")).toBeInTheDocument();
    expect(screen.getByText("No owner")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Next" })).toHaveAttribute(
      "href",
      "/admin/organizations?page=2&pageSize=20"
    );
    expect(screen.getByRole("link", { name: "Northwind Realty" })).toHaveAttribute(
      "href",
      `/admin/organizations/${ORG_ID}`
    );
    expect(
      screen.getByRole("link", { name: "Expired Realty" })
    ).toHaveAttribute(
      "href",
      "/admin/organizations/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
    );
    expect(document.body.textContent).not.toContain(ORG_ID);
    expect(document.body.textContent).not.toContain(USER_ID);
    expect(listPlatformOrganizations).toHaveBeenCalledWith({
      page: "1",
      pageSize: "20",
    });
  });

  it("shows an empty directory without sample companies", async () => {
    listPlatformOrganizations.mockResolvedValue({
      organizations: [],
      page: 1,
      pageSize: 20,
      total: 0,
    });

    render(
      await AdminOrganizationsPage({
        searchParams: Promise.resolve({}),
      })
    );

    expect(screen.getByText("No organizations yet")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByText("Northwind Realty")).not.toBeInTheDocument();
  });

  it("does not load the directory for a non-admin", async () => {
    requirePlatformAdmin.mockRejectedValue(new AuthorizationError());

    await expect(
      AdminOrganizationsPage({ searchParams: Promise.resolve({}) })
    ).rejects.toThrow("REDIRECT:/admin/bootstrap");
    expect(listPlatformOrganizations).not.toHaveBeenCalled();
  });

  it("sends an anonymous session to login before loading companies", async () => {
    requirePlatformAdmin.mockRejectedValue(new AuthenticationError());

    await expect(
      AdminOrganizationsPage({ searchParams: Promise.resolve({}) })
    ).rejects.toThrow("REDIRECT:/login?redirect=/admin/organizations");
    expect(listPlatformOrganizations).not.toHaveBeenCalled();
  });

  it("lets a directory failure reach the console error boundary", async () => {
    const failure = new OperationalError(
      "Platform administration is temporarily unavailable."
    );
    listPlatformOrganizations.mockRejectedValue(failure);

    await expect(
      AdminOrganizationsPage({ searchParams: Promise.resolve({}) })
    ).rejects.toBe(failure);
  });
});
