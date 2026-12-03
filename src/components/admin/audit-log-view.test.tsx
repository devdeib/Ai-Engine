import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AuditLogView } from "@/components/admin/audit-log-view";
import type { PlatformAuditLog } from "@/modules/platform-admin/audit-log";

const filters: PlatformAuditLog["filters"] = {
  source: "organization_entitlement",
  actorType: "system",
  action: "backfill_active",
  organizationId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
};

function event(id: string): PlatformAuditLog["events"][number] {
  return {
    id,
    source: "organization_entitlement",
    action: "backfill_active",
    createdAt: "2026-12-03T00:00:00.000Z",
    actorType: "system",
    actor: null,
    organizationName: "Northwind Realty",
    platformLevel: false,
    fromStatus: null,
    toStatus: "active",
    fromAccessSource: null,
    toAccessSource: "manual_grant",
    reason: null,
  };
}

function log(overrides: Partial<PlatformAuditLog>): PlatformAuditLog {
  return {
    page: 1,
    pageSize: 20,
    total: 4,
    accessiblePageCount: 1,
    filters,
    events: [event("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")],
    ...overrides,
  };
}

describe("audit log pagination boundary", () => {
  it("does not offer another page when every match fits", () => {
    render(<AuditLogView log={log({ total: 4, accessiblePageCount: 1 })} />);

    expect(screen.getByText("4 events match")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Next" })).not.toBeInTheDocument();
    expect(screen.queryByText(/older matching events/)).not.toBeInTheDocument();
  });

  it("stops at the last accessible page when older matches remain", () => {
    render(
      <AuditLogView
        log={log({
          page: 50,
          total: 8000,
          accessiblePageCount: 50,
        })}
      />
    );

    expect(screen.getByText("8000 events match")).toBeInTheDocument();
    expect(screen.getByText("Page 50 of 50")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Next" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Previous" })).toHaveAttribute(
      "href",
      expect.stringContaining("page=49")
    );
    expect(
      screen.getByText(/Only the latest 1000 matching events can be paged here/)
    ).toBeInTheDocument();
    expect(screen.getByText(/older matching events/)).toBeInTheDocument();
  });

  it("resets filters to page 1 and keeps the current filter values", () => {
    render(<AuditLogView log={log({ page: 50, total: 8000, accessiblePageCount: 50 })} />);

    const form = screen.getByRole("button", { name: "Apply" }).closest("form");
    expect(form).toHaveAttribute("action", "/admin/audit");
    expect(form?.querySelector('input[name="page"]')).toHaveValue("1");
    expect(form?.querySelector('select[name="source"]')).toHaveValue(
      "organization_entitlement"
    );
    expect(form?.querySelector('select[name="actorType"]')).toHaveValue("system");
    expect(form?.querySelector('select[name="action"]')).toHaveValue("backfill_active");
    expect(form?.querySelector('input[name="organizationId"]')).toHaveValue(
      "dddddddd-dddd-4ddd-8ddd-dddddddddddd"
    );
  });
});
