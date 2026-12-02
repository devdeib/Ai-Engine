import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

vi.mock("@/lib/env.server", () => ({
  serverEnv: {
    SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key-for-cookie-hmac",
  },
}));

import {
  createPendingConfirmationCookieValue,
  normalizePendingConfirmationEmail,
  parsePendingConfirmationCookieValue,
} from "@/modules/auth/pending-confirmation-cookie";

describe("pending confirmation cookie", () => {
  const originalSecret = process.env.PENDING_CONFIRMATION_SECRET;

  beforeEach(() => {
    process.env.PENDING_CONFIRMATION_SECRET =
      "test-pending-confirmation-secret-32chars";
  });

  afterEach(() => {
    if (originalSecret === undefined) {
      delete process.env.PENDING_CONFIRMATION_SECRET;
    } else {
      process.env.PENDING_CONFIRMATION_SECRET = originalSecret;
    }
  });

  it("normalizes emails for binding", () => {
    expect(normalizePendingConfirmationEmail("  Pilot@Example.COM ")).toBe(
      "pilot@example.com"
    );
  });

  it("round-trips a signed cookie value", () => {
    const value = createPendingConfirmationCookieValue(
      "Pilot@Example.COM",
      1_700_000_000_000
    );
    expect(
      parsePendingConfirmationCookieValue(value, 1_700_000_000_000)
    ).toEqual({ email: "pilot@example.com" });
  });

  it("rejects a tampered cookie payload", () => {
    const value = createPendingConfirmationCookieValue("pilot@example.com");
    const parts = value.split(".");
    const body = Buffer.from(
      JSON.stringify({ e: "attacker@example.com", exp: 9_999_999_999 }),
      "utf8"
    ).toString("base64url");
    const tampered = `${parts[0]}.${body}.${parts[2]}`;
    expect(parsePendingConfirmationCookieValue(tampered)).toBeNull();
  });

  it("rejects an expired cookie", () => {
    const now = 1_700_000_000_000;
    const value = createPendingConfirmationCookieValue(
      "pilot@example.com",
      now
    );
    expect(
      parsePendingConfirmationCookieValue(value, now + 25 * 60 * 60 * 1000)
    ).toBeNull();
  });
});
