import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@supabase/ssr", () => ({
  createServerClient: vi.fn(),
}));

import { createServerClient } from "@supabase/ssr";
import { proxy } from "@/proxy";

function clientWithUser(user: { id: string } | null) {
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

  it("allows a signed-in user into the dashboard", async () => {
    clientWithUser({ id: "user-1" });
    const response = await proxy(
      new NextRequest("https://ai-engine-ecru.vercel.app/dashboard")
    );
    expect(response.headers.get("location")).toBeNull();
  });
});
