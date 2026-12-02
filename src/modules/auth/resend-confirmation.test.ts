import { describe, expect, it } from "vitest";
import {
  GENERIC_RESEND_RATE_LIMIT_MESSAGE,
  GENERIC_RESEND_SUCCESS_MESSAGE,
  isResendRateLimitError,
  resendConfirmationSchema,
  resolveResendConfirmationOutcome,
} from "@/modules/auth/resend-confirmation";

describe("resendConfirmationSchema", () => {
  it("accepts and normalizes a valid email", () => {
    const parsed = resendConfirmationSchema.safeParse({
      email: "  Pilot@Example.COM ",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.email).toBe("pilot@example.com");
    }
  });

  it("rejects a missing email", () => {
    const parsed = resendConfirmationSchema.safeParse({ email: "" });
    expect(parsed.success).toBe(false);
  });

  it("rejects an invalid email", () => {
    const parsed = resendConfirmationSchema.safeParse({
      email: "not-an-email",
    });
    expect(parsed.success).toBe(false);
  });
});

describe("isResendRateLimitError", () => {
  it("detects rate-limit style Auth messages", () => {
    expect(isResendRateLimitError("email rate limit exceeded")).toBe(true);
    expect(
      isResendRateLimitError(
        "For security purposes, you can only request this after 60 seconds."
      )
    ).toBe(true);
    expect(isResendRateLimitError("Too many requests")).toBe(true);
    expect(isResendRateLimitError("over_email_send_rate_limit")).toBe(true);
    expect(isResendRateLimitError("User not found")).toBe(false);
  });
});

describe("resolveResendConfirmationOutcome", () => {
  it("returns the generic success message when Auth succeeds", () => {
    expect(resolveResendConfirmationOutcome(null)).toEqual({
      kind: "success",
      message: GENERIC_RESEND_SUCCESS_MESSAGE,
    });
  });

  it("returns a rate-limit message without leaking Auth details", () => {
    expect(
      resolveResendConfirmationOutcome("over_email_send_rate_limit")
    ).toEqual({
      kind: "rate_limited",
      message: GENERIC_RESEND_RATE_LIMIT_MESSAGE,
    });
  });

  it("maps unknown Auth errors to the generic success response", () => {
    expect(resolveResendConfirmationOutcome("User not found")).toEqual({
      kind: "success",
      message: GENERIC_RESEND_SUCCESS_MESSAGE,
    });
    expect(
      resolveResendConfirmationOutcome("Email address not confirmed")
    ).toEqual({
      kind: "success",
      message: GENERIC_RESEND_SUCCESS_MESSAGE,
    });
  });
});
