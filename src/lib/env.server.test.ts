import { describe, expect, it, afterEach, vi } from "vitest";

describe("serverEnv PENDING_CONFIRMATION_SECRET policy", () => {
  const originalVercelEnv = process.env.VERCEL_ENV;
  const originalServiceRole = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const originalPending = process.env.PENDING_CONFIRMATION_SECRET;

  afterEach(() => {
    if (originalVercelEnv === undefined) {
      delete process.env.VERCEL_ENV;
    } else {
      process.env.VERCEL_ENV = originalVercelEnv;
    }
    if (originalServiceRole === undefined) {
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    } else {
      process.env.SUPABASE_SERVICE_ROLE_KEY = originalServiceRole;
    }
    if (originalPending === undefined) {
      delete process.env.PENDING_CONFIRMATION_SECRET;
    } else {
      process.env.PENDING_CONFIRMATION_SECRET = originalPending;
    }
    vi.resetModules();
  });

  it("requires PENDING_CONFIRMATION_SECRET when VERCEL_ENV is production", async () => {
    process.env.VERCEL_ENV = "production";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";
    delete process.env.PENDING_CONFIRMATION_SECRET;

    await expect(import("@/lib/env.server")).rejects.toThrow(
      /PENDING_CONFIRMATION_SECRET/
    );
  });

  it("accepts a production secret without falling back to the service-role key", async () => {
    process.env.VERCEL_ENV = "production";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";
    process.env.PENDING_CONFIRMATION_SECRET =
      "production-pending-confirmation-secret-value";

    const mod = await import("@/lib/env.server");
    expect(mod.serverEnv.PENDING_CONFIRMATION_SECRET).toBe(
      "production-pending-confirmation-secret-value"
    );
    expect(mod.serverEnv.PENDING_CONFIRMATION_SECRET).not.toBe(
      mod.serverEnv.SUPABASE_SERVICE_ROLE_KEY
    );
  });
});
