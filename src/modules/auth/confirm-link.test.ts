import { describe, expect, it, vi } from "vitest";
import {
  confirmAuthLink,
  confirmErrorPath,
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
});
