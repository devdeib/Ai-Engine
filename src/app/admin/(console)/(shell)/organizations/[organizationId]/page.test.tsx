import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthenticationError } from "@/lib/errors";
import type { PlatformOrganizationDetails } from "@/modules/platform-admin/organization-details";

const {
  redirectMock,
  refreshMock,
  grantOrganizationAccess,
  revokeOrganizationAccess,
  suspendOrganizationAccess,
  reactivateOrganizationAccess,
} = vi.hoisted(() => ({
  redirectMock: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
  refreshMock: vi.fn(),
  grantOrganizationAccess: vi.fn(),
  revokeOrganizationAccess: vi.fn(),
  suspendOrganizationAccess: vi.fn(),
  reactivateOrganizationAccess: vi.fn(),
}));
const requirePlatformAdmin = vi.fn();
const getPlatformOrganizationDetails = vi.fn();

vi.mock("next/navigation", () => ({
  redirect: (url: string) => redirectMock(url),
  usePathname: () =>
    "/admin/organizations/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  useRouter: () => ({ refresh: refreshMock }),
}));

vi.mock("@/modules/platform-admin/organization-access", () => ({
  grantOrganizationAccess: (...args: unknown[]) => grantOrganizationAccess(...args),
  revokeOrganizationAccess: (...args: unknown[]) => revokeOrganizationAccess(...args),
  suspendOrganizationAccess: (...args: unknown[]) => suspendOrganizationAccess(...args),
  reactivateOrganizationAccess: (...args: unknown[]) =>
    reactivateOrganizationAccess(...args),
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
  deleted: false,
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
    grantOrganizationAccess.mockReset();
    revokeOrganizationAccess.mockReset();
    suspendOrganizationAccess.mockReset();
    reactivateOrganizationAccess.mockReset();
    refreshMock.mockReset();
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
    expect(screen.queryByText("Deleted")).not.toBeInTheDocument();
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
    expect(screen.getByRole("button", { name: "Revoke access" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reactivate organization" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Grant access" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Suspend organization" })).not.toBeInTheDocument();
    expect(
      screen.queryByText(/Granting access does not remove the suspension/i)
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /suspend|delete|save|invite|billing/i })).not.toBeInTheDocument();
  });

  it("hides grant, revoke, suspend, and reactivate controls for a deleted organization", async () => {
    getPlatformOrganizationDetails.mockResolvedValue({
      status: "ok",
      details: { ...details, deleted: true },
    });

    render(
      await AdminOrganizationDetailsPage({
        params: Promise.resolve({ organizationId: ORG_ID }),
      })
    );

    expect(screen.getByText("Deleted")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Northwind Realty" })).toBeInTheDocument();
    expect(screen.getByText("Ada Lovelace")).toBeInTheDocument();
    expect(screen.getByText("suspend")).toBeInTheDocument();
    expect(screen.getAllByText("Billing review").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Grant access" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Revoke access" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Suspend organization" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reactivate organization" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Reason")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Suspension reason")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Reactivation reason")).not.toBeInTheDocument();
  });

  it("shows grant access when the source is not free access", async () => {
    getPlatformOrganizationDetails.mockResolvedValue({
      status: "ok",
      details: {
        ...details,
        entitlement: {
          ...details.entitlement,
          status: "suspended",
          accessSource: "none",
        },
      },
    });

    render(
      await AdminOrganizationDetailsPage({
        params: Promise.resolve({ organizationId: ORG_ID }),
      })
    );

    expect(screen.getByRole("button", { name: "Grant access" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Revoke access" })).not.toBeInTheDocument();
    expect(
      screen.getByText(
        "Granting access does not remove the suspension. Reactivation remains a separate operation."
      )
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /invite|billing|member/i })).not.toBeInTheDocument();
  });

  it("requires a reason before granting access", async () => {
    getPlatformOrganizationDetails.mockResolvedValue({
      status: "ok",
      details: {
        ...details,
        entitlement: {
          ...details.entitlement,
          status: "pending",
          accessSource: "none",
        },
      },
    });
    render(
      await AdminOrganizationDetailsPage({
        params: Promise.resolve({ organizationId: ORG_ID }),
      })
    );

    const reason = screen.getByLabelText("Reason");
    expect(reason).toBeRequired();
    fireEvent.submit(reason.closest("form")!);

    expect(screen.getByText("A reason is required.")).toBeInTheDocument();
    expect(grantOrganizationAccess).not.toHaveBeenCalled();
    expect(revokeOrganizationAccess).not.toHaveBeenCalled();
  });

  function pendingGrantDetails() {
    getPlatformOrganizationDetails.mockResolvedValue({
      status: "ok",
      details: {
        ...details,
        entitlement: {
          ...details.entitlement,
          status: "pending",
          accessSource: "none",
        },
      },
    });
  }

  it("shows success and refreshes after a valid grant", async () => {
    pendingGrantDetails();
    grantOrganizationAccess.mockResolvedValue({
      ok: true,
      data: {
        organizationId: ORG_ID,
        action: "grant_manual",
        status: "active",
        accessSource: "manual_grant",
        idempotent: false,
      },
    });

    render(
      await AdminOrganizationDetailsPage({
        params: Promise.resolve({ organizationId: ORG_ID }),
      })
    );

    fireEvent.change(screen.getByLabelText("Reason"), {
      target: { value: "  restore free access  " },
    });
    fireEvent.submit(screen.getByLabelText("Reason").closest("form")!);

    expect(await screen.findByText("Free access granted.")).toBeInTheDocument();
    expect(grantOrganizationAccess).toHaveBeenCalledWith({
      organizationId: ORG_ID,
      reason: "restore free access",
    });
    expect(refreshMock).toHaveBeenCalledTimes(1);
  });

  it("does not refresh after a rejected grant", async () => {
    pendingGrantDetails();
    grantOrganizationAccess.mockResolvedValue({
      ok: false,
      error: {
        code: "ORG_DELETED",
        message: "This organization could not be updated.",
      },
    });

    render(
      await AdminOrganizationDetailsPage({
        params: Promise.resolve({ organizationId: ORG_ID }),
      })
    );

    fireEvent.change(screen.getByLabelText("Reason"), {
      target: { value: "restore free access" },
    });
    fireEvent.submit(screen.getByLabelText("Reason").closest("form")!);

    expect(
      await screen.findByText("This organization could not be updated.")
    ).toBeInTheDocument();
    expect(refreshMock).not.toHaveBeenCalled();
  });

  it("disables the submit button while a grant is pending", async () => {
    pendingGrantDetails();
    let release: (value: unknown) => void = () => undefined;
    grantOrganizationAccess.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        })
    );

    render(
      await AdminOrganizationDetailsPage({
        params: Promise.resolve({ organizationId: ORG_ID }),
      })
    );

    fireEvent.change(screen.getByLabelText("Reason"), {
      target: { value: "restore free access" },
    });
    fireEvent.submit(screen.getByLabelText("Reason").closest("form")!);

    const pendingButton = await screen.findByRole("button", {
      name: "Granting access...",
    });
    expect(pendingButton).toBeDisabled();
    fireEvent.submit(screen.getByLabelText("Reason").closest("form")!);
    expect(grantOrganizationAccess).toHaveBeenCalledTimes(1);

    release({
      ok: true,
      data: {
        organizationId: ORG_ID,
        action: "grant_manual",
        status: "active",
        accessSource: "manual_grant",
        idempotent: false,
      },
    });
    expect(await screen.findByText("Free access granted.")).toBeInTheDocument();
  });

  it("ignores a second submit before the pending state renders", async () => {
    pendingGrantDetails();
    let release: (value: unknown) => void = () => undefined;
    grantOrganizationAccess.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        })
    );

    render(
      await AdminOrganizationDetailsPage({
        params: Promise.resolve({ organizationId: ORG_ID }),
      })
    );

    const form = screen.getByLabelText("Reason").closest("form")!;
    fireEvent.change(screen.getByLabelText("Reason"), {
      target: { value: "restore free access" },
    });
    await act(async () => {
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true })
      );
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true })
      );
    });

    expect(grantOrganizationAccess).toHaveBeenCalledTimes(1);

    release({
      ok: true,
      data: {
        organizationId: ORG_ID,
        action: "grant_manual",
        status: "active",
        accessSource: "manual_grant",
        idempotent: false,
      },
    });
    expect(await screen.findByText("Free access granted.")).toBeInTheDocument();
    expect(refreshMock).toHaveBeenCalledTimes(1);
    expect(suspendOrganizationAccess).not.toHaveBeenCalled();
    expect(reactivateOrganizationAccess).not.toHaveBeenCalled();
  });

  it("shows suspend when the organization is not suspended", async () => {
    getPlatformOrganizationDetails.mockResolvedValue({
      status: "ok",
      details: {
        ...details,
        entitlement: {
          ...details.entitlement,
          status: "active",
          accessSource: "manual_grant",
        },
      },
    });

    render(
      await AdminOrganizationDetailsPage({
        params: Promise.resolve({ organizationId: ORG_ID }),
      })
    );

    expect(screen.getByRole("button", { name: "Suspend organization" })).toBeInTheDocument();
    expect(screen.getByText("Suspending blocks company access. Company data is not deleted.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reactivate organization" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Revoke access" })).toBeInTheDocument();
  });

  it("shows that reactivation does not grant a missing access source", async () => {
    getPlatformOrganizationDetails.mockResolvedValue({
      status: "ok",
      details: {
        ...details,
        entitlement: {
          ...details.entitlement,
          status: "suspended",
          accessSource: "none",
        },
      },
    });

    render(
      await AdminOrganizationDetailsPage({
        params: Promise.resolve({ organizationId: ORG_ID }),
      })
    );

    expect(screen.getByRole("button", { name: "Reactivate organization" })).toBeInTheDocument();
    expect(
      screen.getByText(
        "Reactivation does not grant access when the organization has no access source."
      )
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Suspend organization" })).not.toBeInTheDocument();
  });

  it("requires a reason before suspending", async () => {
    getPlatformOrganizationDetails.mockResolvedValue({
      status: "ok",
      details: {
        ...details,
        entitlement: {
          ...details.entitlement,
          status: "active",
          accessSource: "manual_grant",
        },
      },
    });

    render(
      await AdminOrganizationDetailsPage({
        params: Promise.resolve({ organizationId: ORG_ID }),
      })
    );

    const reason = screen.getByLabelText("Suspension reason");
    expect(reason).toBeRequired();
    fireEvent.submit(reason.closest("form")!);

    expect(screen.getByText("A reason is required.")).toBeInTheDocument();
    expect(suspendOrganizationAccess).not.toHaveBeenCalled();
    expect(grantOrganizationAccess).not.toHaveBeenCalled();
  });

  it("shows suspension success and refreshes after a valid reason", async () => {
    getPlatformOrganizationDetails.mockResolvedValue({
      status: "ok",
      details: {
        ...details,
        entitlement: {
          ...details.entitlement,
          status: "active",
          accessSource: "manual_grant",
        },
      },
    });
    suspendOrganizationAccess.mockResolvedValue({
      ok: true,
      data: {
        organizationId: ORG_ID,
        action: "suspend",
        status: "suspended",
        accessSource: "manual_grant",
        idempotent: false,
      },
    });

    render(
      await AdminOrganizationDetailsPage({
        params: Promise.resolve({ organizationId: ORG_ID }),
      })
    );

    fireEvent.change(screen.getByLabelText("Suspension reason"), {
      target: { value: "  ops hold  " },
    });
    fireEvent.submit(screen.getByLabelText("Suspension reason").closest("form")!);

    expect(
      await screen.findByText("Organization suspended. Company data is unchanged.")
    ).toBeInTheDocument();
    expect(suspendOrganizationAccess).toHaveBeenCalledWith({
      organizationId: ORG_ID,
      reason: "ops hold",
    });
    expect(refreshMock).toHaveBeenCalledTimes(1);
    expect(grantOrganizationAccess).not.toHaveBeenCalled();
    expect(revokeOrganizationAccess).not.toHaveBeenCalled();
  });

  it("shows the RPC error and does not refresh when reactivation is rejected", async () => {
    reactivateOrganizationAccess.mockResolvedValue({
      ok: false,
      error: {
        code: "ACCESS_SOURCE_NONE",
        message: "Reactivation cannot grant access when the organization has no access source.",
      },
    });

    render(
      await AdminOrganizationDetailsPage({
        params: Promise.resolve({ organizationId: ORG_ID }),
      })
    );

    fireEvent.change(screen.getByLabelText("Reactivation reason"), {
      target: { value: "restore access" },
    });
    fireEvent.submit(screen.getByLabelText("Reactivation reason").closest("form")!);

    expect(
      await screen.findByText(
        "Reactivation cannot grant access when the organization has no access source."
      )
    ).toBeInTheDocument();
    expect(screen.queryByText("Organization reactivated.")).not.toBeInTheDocument();
    expect(refreshMock).not.toHaveBeenCalled();
    expect(grantOrganizationAccess).not.toHaveBeenCalled();
  });

  it("ignores a second suspend submit before the pending state renders", async () => {
    getPlatformOrganizationDetails.mockResolvedValue({
      status: "ok",
      details: {
        ...details,
        entitlement: {
          ...details.entitlement,
          status: "active",
          accessSource: "manual_grant",
        },
      },
    });
    let release: (value: unknown) => void = () => undefined;
    suspendOrganizationAccess.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        })
    );

    render(
      await AdminOrganizationDetailsPage({
        params: Promise.resolve({ organizationId: ORG_ID }),
      })
    );

    const form = screen.getByLabelText("Suspension reason").closest("form")!;
    fireEvent.change(screen.getByLabelText("Suspension reason"), {
      target: { value: "ops hold" },
    });
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    expect(suspendOrganizationAccess).toHaveBeenCalledTimes(1);
    release({
      ok: true,
      data: {
        organizationId: ORG_ID,
        action: "suspend",
        status: "suspended",
        accessSource: "manual_grant",
        idempotent: false,
      },
    });
    expect(
      await screen.findByText("Organization suspended. Company data is unchanged.")
    ).toBeInTheDocument();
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
