import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthenticationError, AuthorizationError } from "@/lib/errors";
import type { PlatformAuditLog } from "@/modules/platform-admin/audit-log";

const { redirectMock } = vi.hoisted(() => ({
  redirectMock: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
}));
const requirePlatformAdmin = vi.fn();
const listPlatformAuditEvents = vi.fn();

vi.mock("next/navigation", () => ({
  redirect: (url: string) => redirectMock(url),
  usePathname: () => "/admin/audit",
}));

vi.mock("@/modules/platform-admin/require-platform-admin", () => ({
  requirePlatformAdmin: () => requirePlatformAdmin(),
}));

vi.mock("@/modules/platform-admin/audit-log", () => ({
  listPlatformAuditEvents: (...args: unknown[]) => listPlatformAuditEvents(...args),
}));

vi.mock("@/modules/auth/actions", () => ({
  signOutAction: vi.fn(),
}));

import AdminConsoleLayout from "@/app/admin/(console)/(shell)/layout";
import AdminAuditPage from "@/app/admin/(console)/(shell)/audit/page";

const USER_ID = "11111111-1111-4111-8111-111111111111";

const log: PlatformAuditLog = {
  page: 1,
  pageSize: 20,
  total: 2,
  accessiblePageCount: 1,
  filters: {
    source: null,
    actorType: null,
    action: null,
    organizationId: null,
  },
  events: [
    {
      id: "ffffffff-ffff-4fff-8fff-ffffffffffff",
      source: "platform_admin",
      action: "bootstrap",
      createdAt: "2026-12-03T00:00:00.000Z",
      actorType: "platform_admin",
      actor: {
        displayName: "Ada Lovelace",
        email: "ada@example.com",
        emailConfirmed: true,
      },
      target: {
        displayName: null,
        email: null,
        emailConfirmed: false,
      },
    },
    {
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      source: "organization_entitlement",
      action: "backfill_active",
      createdAt: "2026-12-02T00:00:00.000Z",
      actorType: "system",
      actor: null,
      organizationName: null,
      platformLevel: true,
      fromStatus: null,
      toStatus: "active",
      fromAccessSource: null,
      toAccessSource: "manual_grant",
      reason: "PR1 entitlement backfill",
    },
  ],
};

describe("platform admin audit log", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requirePlatformAdmin.mockResolvedValue({
      userId: USER_ID,
      email: "admin@example.com",
      displayName: "Platform Admin",
    });
    listPlatformAuditEvents.mockResolvedValue(log);
  });

  it("renders the unified log without raw ids or metadata", async () => {
    render(
      await AdminConsoleLayout({
        children: await AdminAuditPage({ searchParams: Promise.resolve({}) }),
      })
    );

    expect(screen.getByRole("heading", { name: "Audit Log" })).toBeInTheDocument();
    expect(screen.getAllByText("Platform admin bootstrap").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Access initialized").length).toBeGreaterThan(0);
    expect(screen.getByText("Ada Lovelace")).toBeInTheDocument();
    expect(screen.getAllByText("Name unavailable").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Platform").length).toBeGreaterThan(0);
    expect(screen.getByText(/PR1 entitlement backfill/)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(USER_ID);
    expect(document.body.textContent).not.toContain("ffffffff-ffff-4fff-8fff-ffffffffffff");
    expect(screen.queryByText(/metadata|secret/i)).not.toBeInTheDocument();
  });

  it("shows an empty log", async () => {
    listPlatformAuditEvents.mockResolvedValue({
      ...log,
      events: [],
      total: 0,
    });

    render(await AdminAuditPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByText("No audit events")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("does not load events for a non-admin", async () => {
    requirePlatformAdmin.mockRejectedValue(new AuthorizationError());
    await expect(AdminAuditPage({ searchParams: Promise.resolve({}) })).rejects.toThrow(
      "REDIRECT:/admin/bootstrap"
    );
    expect(listPlatformAuditEvents).not.toHaveBeenCalled();
  });

  it("sends an anonymous session to login", async () => {
    requirePlatformAdmin.mockRejectedValue(new AuthenticationError());
    await expect(AdminAuditPage({ searchParams: Promise.resolve({}) })).rejects.toThrow(
      "REDIRECT:/login?redirect=/admin/audit"
    );
    expect(listPlatformAuditEvents).not.toHaveBeenCalled();
  });
});
