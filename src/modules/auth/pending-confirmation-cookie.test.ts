import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

vi.mock("@/lib/env.runtime", () => ({
  isProductionRuntime: () => false,
  isProductionRuntimeFromEnv: () => false,
}));

vi.mock("@/lib/env.server", () => ({
  serverEnv: {
    SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key-must-not-be-used",
    PENDING_CONFIRMATION_SECRET: "test-pending-confirmation-secret-32chars",
  },
}));

import {
  createPendingConfirmationCookieValue,
  getPendingConfirmationSigningSecret,
  normalizePendingConfirmationEmail,
  parsePendingConfirmationCookieValue,
} from "@/modules/auth/pending-confirmation-cookie";
import { serverEnv } from "@/lib/env.server";

describe("pending confirmation cookie", () => {
  beforeEach(() => {
    // no-op: secret comes from mocked serverEnv
  });

  afterEach(() => {
    // no-op
  });

  it("uses PENDING_CONFIRMATION_SECRET and never the service-role key", () => {
    const secret = getPendingConfirmationSigningSecret();
    expect(secret).toBe(serverEnv.PENDING_CONFIRMATION_SECRET);
    expect(secret).not.toBe(serverEnv.SUPABASE_SERVICE_ROLE_KEY);
    expect(secret).not.toContain("service-role");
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
