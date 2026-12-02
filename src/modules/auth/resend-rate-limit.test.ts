import { describe, expect, it, vi, beforeEach } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: vi.fn(),
}));

import { createAdminClient } from "@/lib/supabase/admin";
import {
  claimSignupResendAttempt,
  formatResendRateLimitMessage,
  hashSignupEmailForRateLimit,
  releaseSignupResendAttempt,
} from "@/modules/auth/resend-rate-limit";

describe("hashSignupEmailForRateLimit", () => {
  it("hashes the normalized email without returning the email", () => {
    const hash = hashSignupEmailForRateLimit("  Pilot@Example.COM ");
    expect(hash).toHaveLength(64);
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(hash).not.toContain("@");
    expect(hash).toBe(hashSignupEmailForRateLimit("pilot@example.com"));
    expect(hash).not.toBe(hashSignupEmailForRateLimit("other@example.com"));
  });
});

describe("formatResendRateLimitMessage", () => {
  it("includes wait time without account-existence language", () => {
    expect(formatResendRateLimitMessage("cooldown", 45)).toContain("45");
    expect(formatResendRateLimitMessage("window_15m", 120)).toMatch(/15 minutes/);
    expect(formatResendRateLimitMessage("window_60m", 300)).toMatch(/60 minutes/);
    expect(formatResendRateLimitMessage("global_limit", 12)).toContain("12");
    expect(formatResendRateLimitMessage("cooldown", 12)).not.toMatch(
      /account|registered|exists|not found/i
    );
  });
});

describe("claimSignupResendAttempt / releaseSignupResendAttempt", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("calls the service-role RPC with the email hash only", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: { allowed: true, reason: "ok", retry_after_seconds: 60 },
      error: null,
    });
    vi.mocked(createAdminClient).mockReturnValue({ rpc } as never);

    const result = await claimSignupResendAttempt("pilot@example.com");
    expect(result.allowed).toBe(true);
    expect(rpc).toHaveBeenCalledWith("claim_signup_resend_attempt", {
      p_email_hash: hashSignupEmailForRateLimit("pilot@example.com"),
    });
    expect(JSON.stringify(rpc.mock.calls)).not.toContain("pilot@example.com");
  });

  it("maps cooldown denials to a safe wait message", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: {
        allowed: false,
        reason: "cooldown",
        retry_after_seconds: 42,
      },
      error: null,
    });
    vi.mocked(createAdminClient).mockReturnValue({ rpc } as never);

    const result = await claimSignupResendAttempt("pilot@example.com");
    expect(result.allowed).toBe(false);
    expect(result.retryAfterSeconds).toBe(42);
    expect(result.message).toContain("42");
    expect(result.message).not.toMatch(/account|registered|exists/i);
  });

  it("fails closed when the RPC errors", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: null,
      error: { message: "boom email=pilot@example.com" },
    });
    vi.mocked(createAdminClient).mockReturnValue({ rpc } as never);

    const result = await claimSignupResendAttempt("pilot@example.com");
    expect(result.allowed).toBe(false);
    expect(JSON.stringify(result)).not.toContain("pilot@example.com");
  });

  it("releases via the service-role RPC using the hashed email only", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: { released: true, reason: "ok" },
      error: null,
    });
    vi.mocked(createAdminClient).mockReturnValue({ rpc } as never);

    await releaseSignupResendAttempt("pilot@example.com");
    expect(rpc).toHaveBeenCalledWith("release_signup_resend_attempt", {
      p_email_hash: hashSignupEmailForRateLimit("pilot@example.com"),
    });
    expect(JSON.stringify(rpc.mock.calls)).not.toContain("pilot@example.com");
  });
});
