import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@supabase/ssr", () => ({
  createServerClient: vi.fn(),
}));

import { createServerClient } from "@supabase/ssr";
import { proxy } from "@/proxy";

function clientWithUser(
  user: { id: string; email_confirmed_at?: string | null } | null
) {
  vi.mocked(createServerClient).mockReturnValue({
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user } }),
    },
  } as never);
}

describe("dashboard session gate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("sends an anonymous visitor from the dashboard to login", async () => {
    clientWithUser(null);
    const response = await proxy(
      new NextRequest("https://ai-engine-ecru.vercel.app/dashboard")
    );
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toContain("/login");
  });

  it("leaves an anonymous visitor on the login page", async () => {
    clientWithUser(null);
    const response = await proxy(
      new NextRequest("https://ai-engine-ecru.vercel.app/login")
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
  });

  it("allows a signed-in confirmed user into the dashboard", async () => {
    clientWithUser({
      id: "user-1",
      email_confirmed_at: "2026-12-01T10:00:00.000Z",
    });
    const response = await proxy(
      new NextRequest("https://ai-engine-ecru.vercel.app/dashboard")
    );
    expect(response.headers.get("location")).toBeNull();
  });

  it("blocks an unverified session from the dashboard", async () => {
    clientWithUser({ id: "user-1", email_confirmed_at: null });
    const response = await proxy(
      new NextRequest("https://ai-engine-ecru.vercel.app/dashboard")
    );
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "https://ai-engine-ecru.vercel.app/auth/check-email"
    );
  });

  it("sends an anonymous visitor from /admin to login", async () => {
    clientWithUser(null);
    const response = await proxy(
      new NextRequest("https://ai-engine-ecru.vercel.app/admin")
    );
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toContain("/login");
    expect(response.headers.get("location")).toContain("redirect=%2Fadmin");
  });

  it("sends an anonymous visitor from /admin/bootstrap to login", async () => {
    clientWithUser(null);
    const response = await proxy(
      new NextRequest("https://ai-engine-ecru.vercel.app/admin/bootstrap")
    );
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toContain("/login");
  });

  it("blocks an unverified session from /admin/bootstrap", async () => {
    clientWithUser({ id: "user-1", email_confirmed_at: null });
    const response = await proxy(
      new NextRequest("https://ai-engine-ecru.vercel.app/admin/bootstrap")
    );
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "https://ai-engine-ecru.vercel.app/auth/check-email"
    );
  });

  it("blocks an unverified session from /admin", async () => {
    clientWithUser({ id: "user-1", email_confirmed_at: null });
    const response = await proxy(
      new NextRequest("https://ai-engine-ecru.vercel.app/admin")
    );
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "https://ai-engine-ecru.vercel.app/auth/check-email"
    );
  });

  it("blocks an unverified session from later admin sections", async () => {
    clientWithUser({ id: "user-1", email_confirmed_at: null });
    for (const path of ["/admin/organizations", "/admin/audit"]) {
      const response = await proxy(
        new NextRequest(`https://ai-engine-ecru.vercel.app${path}`)
      );
      expect(response.status).toBe(307);
      expect(response.headers.get("location")).toBe(
        "https://ai-engine-ecru.vercel.app/auth/check-email"
      );
    }
  });

  it("sends an anonymous visitor from later admin sections to login", async () => {
    clientWithUser(null);
    const response = await proxy(
      new NextRequest("https://ai-engine-ecru.vercel.app/admin/organizations")
    );
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toContain("/login");
    expect(response.headers.get("location")).toContain(
      "redirect=%2Fadmin%2Forganizations"
    );
  });

  it("allows a confirmed session to reach the admin shell routes", async () => {
    clientWithUser({
      id: "user-1",
      email_confirmed_at: "2026-12-01T10:00:00.000Z",
    });
    for (const path of ["/admin", "/admin/organizations", "/admin/audit"]) {
      const response = await proxy(
        new NextRequest(`https://ai-engine-ecru.vercel.app${path}`)
      );
      expect(response.headers.get("location")).toBeNull();
    }
  });

  it("allows a confirmed session to reach /admin/bootstrap", async () => {
    clientWithUser({
      id: "user-1",
      email_confirmed_at: "2026-12-01T10:00:00.000Z",
    });
    const response = await proxy(
      new NextRequest("https://ai-engine-ecru.vercel.app/admin/bootstrap")
    );
    expect(response.headers.get("location")).toBeNull();
  });

  it("does not bounce an unverified user from login to the dashboard", async () => {
    clientWithUser({ id: "user-1", email_confirmed_at: null });
    const response = await proxy(
      new NextRequest("https://ai-engine-ecru.vercel.app/login")
    );
    expect(response.headers.get("location")).toBeNull();
  });
});
