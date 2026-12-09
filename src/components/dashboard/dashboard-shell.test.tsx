import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import type { OrganizationWithRole, Profile } from "@/lib/db/types";

vi.mock("next/navigation", () => ({
  usePathname: vi.fn(() => "/dashboard/identities"),
  useRouter: vi.fn(() => ({ refresh: vi.fn() })),
}));

vi.mock("@/modules/auth/actions", () => ({
  signOutAction: vi.fn(),
}));

vi.mock("@/modules/organizations/actions", () => ({
  setCurrentOrganizationAction: vi.fn(),
}));

import { DashboardShell } from "./dashboard-shell";

const profile: Profile = {
  id: "00000000-0000-4000-8000-000000000001",
  display_name: "Agent User",
  avatar_url: null,
  created_at: "2026-08-20T00:00:00Z",
  updated_at: "2026-08-20T00:00:00Z",
};

const organization: OrganizationWithRole = {
  id: "aaaaaaaa-0000-0000-0000-000000000001",
  name: "Acme Realty",
  slug: "acme",
  industry: "real_estate",
  country: "United Arab Emirates",
  city: "Dubai",
  website: null,
  description: null,
  created_at: "2026-08-20T00:00:00Z",
  updated_at: "2026-08-20T00:00:00Z",
  deleted_at: null,
  role: "agent",
};

describe("DashboardShell navigation", () => {
  it("brands the product as ZEUS", () => {
    render(
      <DashboardShell
        profile={profile}
        organizations={[organization]}
        currentOrganization={organization}
        isPlatformAdmin={false}
      >
        <div>content</div>
      </DashboardShell>
    );

    expect(screen.getAllByText("ZEUS").length).toBeGreaterThan(0);
    expect(screen.getAllByText("AI SALES AGENT").length).toBeGreaterThan(0);
  });

  it("includes Overview, Leads, Conversations, and Activity", () => {
    render(
      <DashboardShell
        profile={profile}
        organizations={[organization]}
        currentOrganization={organization}
        isPlatformAdmin={false}
      >
        <div>content</div>
      </DashboardShell>
    );

    expect(screen.getAllByRole("link", { name: "Overview" }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("link", { name: "Leads" }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("link", { name: "Conversations" }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("link", { name: "Activity" }).length).toBeGreaterThan(0);
  });
  it("includes a Channels item pointing at /dashboard/channels", () => {
    render(
      <DashboardShell
        profile={profile}
        organizations={[organization]}
        currentOrganization={organization}
        isPlatformAdmin={false}
      >
        <div>content</div>
      </DashboardShell>
    );

    const links = screen.getAllByRole("link", { name: "Channels" });
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      expect(link).toHaveAttribute("href", "/dashboard/channels");
    }
  });

  it("includes a Channel Identities item pointing at /dashboard/identities", () => {
    render(
      <DashboardShell
        profile={profile}
        organizations={[organization]}
        currentOrganization={organization}
        isPlatformAdmin={false}
      >
        <div>content</div>
      </DashboardShell>
    );

    const links = screen.getAllByRole("link", { name: "Channel Identities" });
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      expect(link).toHaveAttribute("href", "/dashboard/identities");
    }
  });

  it("hides workspace links when no organization is accessible", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <DashboardShell
        profile={profile}
        organizations={[]}
        currentOrganization={null}
        isPlatformAdmin
      >
        <div>content</div>
      </DashboardShell>
    );

    expect(screen.queryByRole("link", { name: "Overview" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Leads" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Conversations" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Activity" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Follow-ups" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Appointments" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Channels" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Channel Identities" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "AI Agent" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Settings" })).not.toBeInTheDocument();
    expect(screen.getByText("Agent User")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Platform Admin" })).toHaveAttribute(
      "href",
      "/admin"
    );

    await user.click(screen.getByRole("button", { name: "Open menu" }));
    expect(screen.queryByRole("link", { name: "Leads" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Platform Admin" })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "Sign out" })).toHaveLength(2);

    rerender(
      <DashboardShell
        profile={profile}
        organizations={[organization]}
        currentOrganization={organization}
        isPlatformAdmin={false}
      >
        <div>content</div>
      </DashboardShell>
    );

    expect(screen.getAllByRole("link", { name: "Overview" }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("link", { name: "Leads" }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("link", { name: "Settings" }).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Agent User").length).toBeGreaterThan(0);
    expect(screen.getAllByRole("button", { name: "Sign out" }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("link", { name: "Platform Admin" })).not.toBeInTheDocument();
  });

  it("shows a Platform Admin link only for a platform admin", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <DashboardShell
        profile={profile}
        organizations={[organization]}
        currentOrganization={organization}
        isPlatformAdmin
      >
        <div>content</div>
      </DashboardShell>
    );

    const links = screen.getAllByRole("link", { name: "Platform Admin" });
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute("href", "/admin");
    expect(screen.getByText("Platform")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Leads" }).length).toBeGreaterThan(0);

    await user.click(screen.getByRole("button", { name: "Open menu" }));
    expect(screen.getAllByRole("link", { name: "Platform Admin" })).toHaveLength(2);

    rerender(
      <DashboardShell
        profile={profile}
        organizations={[organization]}
        currentOrganization={organization}
        isPlatformAdmin={false}
      >
        <div>content</div>
      </DashboardShell>
    );
    expect(screen.queryByRole("link", { name: "Platform Admin" })).not.toBeInTheDocument();
  });

  it("does not decide platform access in the client shell", () => {
    const source = readFileSync(
      resolve(process.cwd(), "src/components/dashboard/dashboard-shell.tsx"),
      "utf8"
    );
    expect(source).not.toContain("requirePlatformAdmin");
    expect(source).not.toContain("@/lib/supabase/admin");
    expect(source).not.toContain("createClient");
    expect(source).not.toContain("organization_members");
    expect(source).not.toContain("platform_admins");
  });
});
