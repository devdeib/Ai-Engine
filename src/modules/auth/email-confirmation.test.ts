import { describe, expect, it } from "vitest";
import {
  isEmailConfirmed,
  isEmailNotConfirmedAuthError,
} from "@/modules/auth/email-confirmation";

describe("isEmailConfirmed", () => {
  it("requires a non-empty email_confirmed_at timestamp", () => {
    expect(isEmailConfirmed(null)).toBe(false);
    expect(isEmailConfirmed({ id: "u1" })).toBe(false);
    expect(isEmailConfirmed({ id: "u1", email_confirmed_at: null })).toBe(
      false
    );
    expect(isEmailConfirmed({ id: "u1", email_confirmed_at: "   " })).toBe(
      false
    );
    expect(
      isEmailConfirmed({
        id: "u1",
        email_confirmed_at: "2026-12-01T10:00:00.000Z",
      })
    ).toBe(true);
  });
});

describe("isEmailNotConfirmedAuthError", () => {
  it("detects unconfirmed-email Auth failures", () => {
    expect(isEmailNotConfirmedAuthError("Email not confirmed")).toBe(true);
    expect(
      isEmailNotConfirmedAuthError("Please confirm your email before signing in")
    ).toBe(true);
    expect(isEmailNotConfirmedAuthError("Invalid login credentials")).toBe(
      false
    );
  });
});
