import { describe, expect, it, vi } from "vitest";
import {
  confirmAuthLink,
  confirmErrorPath,
  confirmFailureReason,
  confirmSuccessPath,
  parseConfirmQuery,
} from "@/modules/auth/confirm-link";

describe("parseConfirmQuery", () => {
  it("accepts an invitation token", () => {
    const params = new URLSearchParams({
      token_hash: "invite-hash",
      type: "invite",
    });
    expect(parseConfirmQuery(params)).toEqual({
      ok: true,
      tokenHash: "invite-hash",
      type: "invite",
    });
  });

  it("accepts a recovery token", () => {
    const params = new URLSearchParams({
      token_hash: "recovery-hash",
      type: "recovery",
    });
    expect(parseConfirmQuery(params)).toEqual({
      ok: true,
      tokenHash: "recovery-hash",
      type: "recovery",
    });
  });

  it("accepts a signup confirmation token", () => {
    const params = new URLSearchParams({
      token_hash: "signup-hash",
      type: "signup",
    });
    expect(parseConfirmQuery(params)).toEqual({
      ok: true,
      tokenHash: "signup-hash",
      type: "signup",
    });
  });

  it("accepts an email confirmation token", () => {
    const params = new URLSearchParams({
      token_hash: "email-hash",
      type: "email",
    });
    expect(parseConfirmQuery(params)).toEqual({
      ok: true,
      tokenHash: "email-hash",
      type: "email",
    });
  });

  it("rejects a missing token hash", () => {
    expect(parseConfirmQuery(new URLSearchParams({ type: "invite" }))).toEqual({
      ok: false,
      reason: "missing",
    });
  });

  it("rejects an unsupported token type", () => {
    const params = new URLSearchParams({
      token_hash: "hash",
      type: "magiclink",
    });
    expect(parseConfirmQuery(params)).toEqual({
      ok: false,
      reason: "unsupported",
    });
  });

  it("rejects a missing type", () => {
    expect(
      parseConfirmQuery(new URLSearchParams({ token_hash: "hash" }))
    ).toEqual({ ok: false, reason: "unsupported" });
  });
});

describe("confirmSuccessPath", () => {
  it("sends invite and recovery to set-password", () => {
    expect(confirmSuccessPath("invite")).toBe("/auth/set-password");
    expect(confirmSuccessPath("recovery")).toBe("/auth/set-password");
  });

  it("sends signup and email verification to the dashboard", () => {
    expect(confirmSuccessPath("signup")).toBe("/dashboard");
    expect(confirmSuccessPath("email")).toBe("/dashboard");
  });
});

describe("confirmFailureReason", () => {
  it("maps already-verified and reused links to expired", () => {
    expect(confirmFailureReason("Email link is invalid or has expired")).toBe(
      "expired"
    );
    expect(confirmFailureReason("Token has already been used")).toBe("expired");
    expect(confirmFailureReason("Email already verified")).toBe("expired");
  });
});

describe("confirmAuthLink", () => {
  it("verifies a valid invitation token", async () => {
    const verifyOtp = vi.fn().mockResolvedValue({ error: null });
    const result = await confirmAuthLink(
      { auth: { verifyOtp } },
      { tokenHash: "invite-hash", type: "invite" }
    );
    expect(result).toEqual({ ok: true });
    expect(verifyOtp).toHaveBeenCalledWith({
      token_hash: "invite-hash",
      type: "invite",
    });
  });

  it("verifies a valid recovery token", async () => {
    const verifyOtp = vi.fn().mockResolvedValue({ error: null });
    const result = await confirmAuthLink(
      { auth: { verifyOtp } },
      { tokenHash: "recovery-hash", type: "recovery" }
    );
    expect(result).toEqual({ ok: true });
    expect(verifyOtp).toHaveBeenCalledWith({
      token_hash: "recovery-hash",
      type: "recovery",
    });
  });

  it("verifies a valid signup confirmation token", async () => {
    const verifyOtp = vi.fn().mockResolvedValue({ error: null });
    const result = await confirmAuthLink(
      { auth: { verifyOtp } },
      { tokenHash: "signup-hash", type: "signup" }
    );
    expect(result).toEqual({ ok: true });
    expect(verifyOtp).toHaveBeenCalledWith({
      token_hash: "signup-hash",
      type: "signup",
    });
  });

  it("maps an expired token without returning the hash", async () => {
    const verifyOtp = vi.fn().mockResolvedValue({
      error: { message: "Email link is invalid or has expired" },
    });
    const result = await confirmAuthLink(
      { auth: { verifyOtp } },
      { tokenHash: "spent-hash", type: "invite" }
    );
    expect(result).toEqual({ ok: false, reason: "expired" });
    expect(JSON.stringify(result)).not.toContain("spent-hash");
    expect(confirmErrorPath("expired")).toBe(
      "/auth/confirm/error?reason=expired"
    );
  });

  it("maps an invalid token", async () => {
    const verifyOtp = vi.fn().mockResolvedValue({
      error: { message: "Token has invalid format" },
    });
    const result = await confirmAuthLink(
      { auth: { verifyOtp } },
      { tokenHash: "bad", type: "recovery" }
    );
    expect(result).toEqual({ ok: false, reason: "invalid" });
  });

  it("maps a failed signup confirmation without returning the hash", async () => {
    const verifyOtp = vi.fn().mockResolvedValue({
      error: { message: "Email link is invalid or has expired" },
    });
    const result = await confirmAuthLink(
      { auth: { verifyOtp } },
      { tokenHash: "signup-spent", type: "signup" }
    );
    expect(result).toEqual({ ok: false, reason: "expired" });
    expect(JSON.stringify(result)).not.toContain("signup-spent");
  });
});
