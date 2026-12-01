import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@supabase/ssr", () => ({
  createServerClient: vi.fn(),
}));

vi.mock("@/lib/logger", () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

import { createServerClient } from "@supabase/ssr";
import { logger } from "@/lib/logger";
import { GET } from "@/app/(auth)/auth/confirm/route";

function request(query: string) {
  return new NextRequest(`https://ai-engine-ecru.vercel.app/auth/confirm${query}`);
}

function clientThatSetsSession() {
  vi.mocked(createServerClient).mockImplementation((_url, _key, options) => {
    return {
      auth: {
        verifyOtp: vi.fn(async () => {
          const setAll = options.cookies.setAll;
          if (!setAll) {
            throw new Error("setAll is required");
          }
          setAll(
            [
              {
                name: "sb-access-token",
                value: "access-session",
                options: { httpOnly: true, path: "/", sameSite: "lax" },
              },
              {
                name: "sb-refresh-token",
                value: "refresh-session",
                options: { httpOnly: true, path: "/", sameSite: "lax" },
              },
            ],
            {
              "cache-control":
                "private, no-cache, no-store, must-revalidate, max-age=0",
              expires: "0",
              pragma: "no-cache",
            }
          );
          return { error: null };
        }),
      },
    } as never;
  });
}

describe("GET /auth/confirm", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("verifies an invitation token, sets session cookies on the redirect, and hides the hash", async () => {
    clientThatSetsSession();

    const response = await GET(
      request("?token_hash=invite-hash&type=invite")
    );
    const location = response.headers.get("location") ?? "";
    const setCookie = response.headers.getSetCookie().join("\n");

    expect(response.status).toBe(307);
    expect(location).toBe("https://ai-engine-ecru.vercel.app/auth/set-password");
    expect(location).not.toContain("invite-hash");
    expect(location).not.toContain("token_hash");
    expect(setCookie).toContain("sb-access-token=access-session");
    expect(setCookie).toContain("sb-refresh-token=refresh-session");
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(response.headers.get("cache-control")).toContain("private");
    expect(createServerClient).toHaveBeenCalled();
  });

  it("verifies a recovery token and persists both session cookies", async () => {
    clientThatSetsSession();

    const response = await GET(
      request("?token_hash=recovery-hash&type=recovery")
    );
    const setCookie = response.headers.getSetCookie().join("\n");

    expect(response.headers.get("location")).toBe(
      "https://ai-engine-ecru.vercel.app/auth/set-password"
    );
    expect(setCookie).toContain("sb-access-token=access-session");
    expect(setCookie).toContain("sb-refresh-token=refresh-session");
  });

  it("verifies a signup token and opens the dashboard with session cookies", async () => {
    clientThatSetsSession();

    const response = await GET(
      request("?token_hash=signup-hash&type=signup")
    );
    const location = response.headers.get("location") ?? "";
    const setCookie = response.headers.getSetCookie().join("\n");

    expect(response.status).toBe(307);
    expect(location).toBe("https://ai-engine-ecru.vercel.app/dashboard");
    expect(location).not.toContain("signup-hash");
    expect(location).not.toContain("token_hash");
    expect(setCookie).toContain("sb-access-token=access-session");
    expect(setCookie).toContain("sb-refresh-token=refresh-session");
    expect(setCookie).toMatch(/HttpOnly/i);
  });

  it("sends a failed signup confirmation to the expired error page", async () => {
    vi.mocked(createServerClient).mockReturnValue({
      auth: {
        verifyOtp: vi.fn().mockResolvedValue({
          error: { message: "Email link is invalid or has expired" },
        }),
      },
    } as never);

    const response = await GET(request("?token_hash=spent-signup&type=signup"));
    const location = response.headers.get("location") ?? "";

    expect(location).toBe(
      "https://ai-engine-ecru.vercel.app/auth/confirm/error?reason=expired"
    );
    expect(location).not.toContain("spent-signup");
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  it("sends an expired token to the recovery message without cookies or the hash", async () => {
    vi.mocked(createServerClient).mockReturnValue({
      auth: {
        verifyOtp: vi.fn().mockResolvedValue({
          error: { message: "Email link is invalid or has expired" },
        }),
      },
    } as never);

    const response = await GET(request("?token_hash=spent-hash&type=invite"));
    const location = response.headers.get("location") ?? "";

    expect(location).toBe(
      "https://ai-engine-ecru.vercel.app/auth/confirm/error?reason=expired"
    );
    expect(location).not.toContain("spent-hash");
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith("Auth confirmation failed", {
      reason: "expired",
    });
  });

  it("sends an invalid token to the invalid-link message", async () => {
    vi.mocked(createServerClient).mockReturnValue({
      auth: {
        verifyOtp: vi.fn().mockResolvedValue({
          error: { message: "Token has invalid format" },
        }),
      },
    } as never);

    const response = await GET(request("?token_hash=bad&type=recovery"));
    expect(response.headers.get("location")).toContain("reason=invalid");
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  it("rejects a missing token hash before calling Auth", async () => {
    const response = await GET(request("?type=invite"));
    expect(response.headers.get("location")).toContain("reason=missing");
    expect(createServerClient).not.toHaveBeenCalled();
  });

  it("rejects an unsupported token type before calling Auth", async () => {
    const response = await GET(request("?token_hash=hash&type=magiclink"));
    expect(response.headers.get("location")).toContain("reason=unsupported");
    expect(createServerClient).not.toHaveBeenCalled();
  });
});
