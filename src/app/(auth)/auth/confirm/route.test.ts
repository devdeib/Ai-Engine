import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(),
}));

vi.mock("@/lib/logger", () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

import { createClient } from "@/lib/supabase/server";
import { logger } from "@/lib/logger";
import { GET } from "@/app/(auth)/auth/confirm/route";

function request(query: string) {
  return new NextRequest(`https://ai-engine-ecru.vercel.app/auth/confirm${query}`);
}

describe("GET /auth/confirm", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("establishes a session for a valid invitation token and drops the hash from the next URL", async () => {
    const verifyOtp = vi.fn().mockResolvedValue({ error: null });
    vi.mocked(createClient).mockResolvedValue({ auth: { verifyOtp } } as never);

    const response = await GET(
      request("?token_hash=invite-hash&type=invite")
    );

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "https://ai-engine-ecru.vercel.app/auth/set-password"
    );
    expect(response.headers.get("location")).not.toContain("invite-hash");
    expect(verifyOtp).toHaveBeenCalledWith({
      token_hash: "invite-hash",
      type: "invite",
    });
  });

  it("establishes a session for a valid recovery token", async () => {
    const verifyOtp = vi.fn().mockResolvedValue({ error: null });
    vi.mocked(createClient).mockResolvedValue({ auth: { verifyOtp } } as never);

    const response = await GET(
      request("?token_hash=recovery-hash&type=recovery")
    );

    expect(response.headers.get("location")).toBe(
      "https://ai-engine-ecru.vercel.app/auth/set-password"
    );
    expect(verifyOtp).toHaveBeenCalledWith({
      token_hash: "recovery-hash",
      type: "recovery",
    });
  });

  it("sends an expired token to the recovery message without the hash", async () => {
    const verifyOtp = vi.fn().mockResolvedValue({
      error: { message: "Email link is invalid or has expired" },
    });
    vi.mocked(createClient).mockResolvedValue({ auth: { verifyOtp } } as never);

    const response = await GET(request("?token_hash=spent-hash&type=invite"));
    const location = response.headers.get("location") ?? "";

    expect(location).toBe(
      "https://ai-engine-ecru.vercel.app/auth/confirm/error?reason=expired"
    );
    expect(location).not.toContain("spent-hash");
    expect(logger.warn).toHaveBeenCalledWith("Auth confirmation failed", {
      reason: "expired",
    });
  });

  it("sends an invalid token to the invalid-link message", async () => {
    const verifyOtp = vi.fn().mockResolvedValue({
      error: { message: "Token has invalid format" },
    });
    vi.mocked(createClient).mockResolvedValue({ auth: { verifyOtp } } as never);

    const response = await GET(request("?token_hash=bad&type=recovery"));
    expect(response.headers.get("location")).toContain("reason=invalid");
  });

  it("rejects a missing token hash before calling Auth", async () => {
    const response = await GET(request("?type=invite"));
    expect(response.headers.get("location")).toContain("reason=missing");
    expect(createClient).not.toHaveBeenCalled();
  });

  it("rejects an unsupported token type before calling Auth", async () => {
    const response = await GET(
      request("?token_hash=hash&type=magiclink")
    );
    expect(response.headers.get("location")).toContain("reason=unsupported");
    expect(createClient).not.toHaveBeenCalled();
  });
});
