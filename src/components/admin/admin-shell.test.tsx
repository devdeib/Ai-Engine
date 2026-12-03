import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/admin",
}));

vi.mock("@/modules/auth/actions", () => ({
  signOutAction: vi.fn(),
}));

import { AdminShell } from "@/components/admin/admin-shell";

describe("platform admin shell", () => {
  it("shows platform navigation and not the company workspace", () => {
    render(
      <AdminShell email="admin@example.com" displayName="Platform Owner">
        <p>Overview body</p>
      </AdminShell>
    );

    expect(screen.getByRole("link", { name: "Overview" })).toHaveAttribute(
      "href",
      "/admin"
    );
    expect(screen.getByRole("link", { name: "Organizations" })).toHaveAttribute(
      "href",
      "/admin/organizations"
    );
    expect(screen.getByRole("link", { name: "Audit Log" })).toHaveAttribute(
      "href",
      "/admin/audit"
    );
    expect(screen.getByText("PLATFORM ADMIN")).toBeInTheDocument();
    expect(screen.getByText("Platform administration")).toBeInTheDocument();
    expect(screen.getAllByText("Platform Owner").length).toBeGreaterThan(0);
    expect(screen.queryByRole("link", { name: "Leads" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Settings" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Workspace")).not.toBeInTheDocument();
  });

  it("opens the mobile navigation", async () => {
    const user = userEvent.setup();
    render(
      <AdminShell email="admin@example.com" displayName={null}>
        <p>Overview body</p>
      </AdminShell>
    );

    await user.click(screen.getByRole("button", { name: "Open menu" }));
    expect(screen.getByRole("button", { name: "Close menu" })).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Audit Log" })).toHaveLength(2);
  });

  it("does not import the service-role client", () => {
    const source = readFileSync(
      resolve(process.cwd(), "src/components/admin/admin-shell.tsx"),
      "utf8"
    );
    expect(source).toContain('"use client"');
    expect(source).not.toContain("@/lib/supabase/admin");
    expect(source).not.toContain("@/lib/env.server");
    expect(source).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
    expect(source).not.toContain("userId");
    expect(source).not.toContain("service_role");
    expect(source).not.toContain("requirePlatformAdmin");
  });
});
