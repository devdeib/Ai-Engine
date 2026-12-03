import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthenticationError } from "@/lib/errors";
import type { PlatformOrganizationDetails } from "@/modules/platform-admin/organization-details";

const { redirectMock } = vi.hoisted(() => ({
  redirectMock: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
}));
const requirePlatformAdmin = vi.fn();
const getPlatformOrganizationDetails = vi.fn();

vi.mock("next/navigation", () => ({
  redirect: (url: string) => redirectMock(url),
  usePathname: () =>
    "/admin/organizations/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
}));

vi.mock("@/modules/platform-admin/require-platform-admin", () => ({
  requirePlatformAdmin: () => requirePlatformAdmin(),
}));

vi.mock("@/modules/platform-admin/organization-details", () => ({
  getPlatformOrganizationDetails: (organizationId: string) =>
    getPlatformOrganizationDetails(organizationId),
}));

vi.mock("@/modules/auth/actions", () => ({
  signOutAction: vi.fn(),
}));

import AdminOrganizationDetailsPage from "@/app/admin/(console)/(shell)/organizations/[organizationId]/page";

const ORG_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER_ID = "11111111-1111-4111-8111-111111111111";

const details: PlatformOrganizationDetails = {
  name: "Northwind Realty",
  slug: "northwind",
  industry: "Real estate",
  country: "United Arab Emirates",
  city: "Dubai",
  website: "https://northwind.example",
  description: "Coastal homes",
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-03T00:00:00.000Z",
  deleted: true,
  members: [
    {
      displayName: "Ada Lovelace",
      email: "ada@example.com",
      emailConfirmed: true,
      role: "owner",
      joinedAt: "2026-12-01T00:00:00.000Z",
    },
    {
      displayName: null,
      email: null,
      emailConfirmed: false,
      role: "owner",
      joinedAt: "2026-12-02T00:00:00.000Z",
    },
    {
      displayName: "Agent User",
      email: "agent@example.com",
      emailConfirmed: false,
      role: "agent",
      joinedAt: "2026-12-02T00:00:00.000Z",
    },
  ],
  memberCount: 3,
  membersTruncated: false,
  entitlement: {
    status: "suspended",
    accessSource: "manual_grant",
    expiresAt: null,
    suspendedAt: "2026-12-04T00:00:00.000Z",
    suspendedReason: "Billing review",
    reactivatedAt: null,
    notes: "auto free access on signup",
    grantedBy: {
      displayName: "Grantor",
      email: "grantor@example.com",
      emailConfirmed: true,
    },
  },
  entitlementEvents: [
    {
      action: "suspend",
      actorType: "platform_admin",
      fromStatus: "active",
      toStatus: "suspended",
      fromAccessSource: "manual_grant",
      toAccessSource: "manual_grant",
      reason: "Billing review",
      createdAt: "2026-12-04T00:00:00.000Z",
    },
  ],
  entitlementEventCount: 1,
  eventsTruncated: false,
};

describe("organization details page", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requirePlatformAdmin.mockResolvedValue({
      userId: USER_ID,
      email: "admin@example.com",
      displayName: "Platform Admin",
    });
    getPlatformOrganizationDetails.mockResolvedValue({
      status: "ok",
      details,
    });
  });

  it("renders the company record and access activity", async () => {
    render(
      await AdminOrganizationDetailsPage({
        params: Promise.resolve({ organizationId: ORG_ID }),
      })
    );

    expect(screen.getByRole("heading", { name: "Northwind Realty" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Organizations" })).toHaveAttribute(
      "href",
      "/admin/organizations"
    );
    expect(screen.getByText("Deleted")).toBeInTheDocument();
    expect(screen.getByText("Ada Lovelace")).toBeInTheDocument();
    expect(screen.getByText("Name unavailable")).toBeInTheDocument();
    expect(screen.getByText("Email unavailable")).toBeInTheDocument();
    expect(screen.getAllByText("Owner").length).toBeGreaterThan(0);
    expect(screen.getByText("Agent")).toBeInTheDocument();
    expect(screen.getByText("Unconfirmed")).toBeInTheDocument();
    expect(screen.getAllByText("Billing review").length).toBeGreaterThan(0);
    expect(screen.getByText("suspend")).toBeInTheDocument();
    expect(screen.getByText("Platform admin")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(USER_ID);
    expect(screen.queryByRole("button", { name: /suspend|delete|save/i })).not.toBeInTheDocument();
  });

  it("shows a not-found state without loading a missing record's fields", async () => {
    getPlatformOrganizationDetails.mockResolvedValue({ status: "missing" });

    render(
      await AdminOrganizationDetailsPage({
        params: Promise.resolve({ organizationId: ORG_ID }),
      })
    );

    expect(screen.getByRole("heading", { name: "Organization not found" })).toBeInTheDocument();
    expect(screen.queryByText("Northwind Realty")).not.toBeInTheDocument();
  });

  it("does not load details for an anonymous session", async () => {
    requirePlatformAdmin.mockRejectedValue(new AuthenticationError());

    await expect(
      AdminOrganizationDetailsPage({
        params: Promise.resolve({ organizationId: ORG_ID }),
      })
    ).rejects.toThrow(`REDIRECT:/login?redirect=/admin/organizations/${ORG_ID}`);
    expect(getPlatformOrganizationDetails).not.toHaveBeenCalled();
  });
});
