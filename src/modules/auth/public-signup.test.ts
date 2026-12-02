import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: vi.fn(),
}));

vi.mock("@/lib/logger", () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

import { createAdminClient } from "@/lib/supabase/admin";
import { logger } from "@/lib/logger";
import {
  isDatabasePublicSignupEnabled,
  isPublicSignupAllowed,
  isPublicSignupEnabled,
  isPublicSignupEnvEnabled,
} from "@/modules/auth/public-signup";

function mockQuotaRow(publicSignupEnabled: boolean | null, error?: { message: string }) {
  const maybeSingle = vi.fn().mockResolvedValue({
    data:
      publicSignupEnabled === null
        ? null
        : { public_signup_enabled: publicSignupEnabled },
    error: error ?? null,
  });
  const eq = vi.fn().mockReturnValue({ maybeSingle });
  const select = vi.fn().mockReturnValue({ eq });
  const from = vi.fn().mockReturnValue({ select });
  vi.mocked(createAdminClient).mockReturnValue({ from } as never);
  return { from, select, eq, maybeSingle };
}

describe("public signup env gate", () => {
  const original = process.env.ALLOW_PUBLIC_SIGNUP;

  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.ALLOW_PUBLIC_SIGNUP;
  });

  afterEach(() => {
    if (original === undefined) {
      delete process.env.ALLOW_PUBLIC_SIGNUP;
    } else {
      process.env.ALLOW_PUBLIC_SIGNUP = original;
    }
  });

  it("is disabled by default", () => {
    expect(isPublicSignupEnvEnabled()).toBe(false);
    expect(isPublicSignupEnabled()).toBe(false);
  });

  it("is enabled only when ALLOW_PUBLIC_SIGNUP=true", () => {
    process.env.ALLOW_PUBLIC_SIGNUP = "true";
    expect(isPublicSignupEnvEnabled()).toBe(true);
  });

  it("treats other values as disabled", () => {
    process.env.ALLOW_PUBLIC_SIGNUP = "1";
    expect(isPublicSignupEnvEnabled()).toBe(false);
    process.env.ALLOW_PUBLIC_SIGNUP = "false";
    expect(isPublicSignupEnvEnabled()).toBe(false);
  });
});

describe("isDatabasePublicSignupEnabled", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns true when the singleton switch is enabled", async () => {
    mockQuotaRow(true);
    await expect(isDatabasePublicSignupEnabled()).resolves.toBe(true);
  });

  it("returns false when the singleton switch is disabled", async () => {
    mockQuotaRow(false);
    await expect(isDatabasePublicSignupEnabled()).resolves.toBe(false);
  });

  it("fails closed when the singleton row is missing", async () => {
    mockQuotaRow(null);
    await expect(isDatabasePublicSignupEnabled()).resolves.toBe(false);
    expect(logger.error).toHaveBeenCalled();
  });

  it("fails closed on query errors", async () => {
    mockQuotaRow(null, { message: "permission denied" });
    await expect(isDatabasePublicSignupEnabled()).resolves.toBe(false);
    expect(logger.error).toHaveBeenCalled();
  });
});

describe("isPublicSignupAllowed", () => {
  const original = process.env.ALLOW_PUBLIC_SIGNUP;

  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.ALLOW_PUBLIC_SIGNUP;
  });

  afterEach(() => {
    if (original === undefined) {
      delete process.env.ALLOW_PUBLIC_SIGNUP;
    } else {
      process.env.ALLOW_PUBLIC_SIGNUP = original;
    }
  });

  it("requires both the env gate and the database switch", async () => {
    process.env.ALLOW_PUBLIC_SIGNUP = "true";
    mockQuotaRow(true);
    await expect(isPublicSignupAllowed()).resolves.toBe(true);
  });

  it("rejects when ALLOW_PUBLIC_SIGNUP is disabled without reading the DB", async () => {
    mockQuotaRow(true);
    await expect(isPublicSignupAllowed()).resolves.toBe(false);
    expect(createAdminClient).not.toHaveBeenCalled();
  });

  it("rejects when the database switch is disabled", async () => {
    process.env.ALLOW_PUBLIC_SIGNUP = "true";
    mockQuotaRow(false);
    await expect(isPublicSignupAllowed()).resolves.toBe(false);
  });
});
