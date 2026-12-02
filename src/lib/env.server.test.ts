import { describe, expect, it, afterEach, vi } from "vitest";
import { isProductionRuntimeFromEnv } from "@/lib/env.runtime";

describe("isProductionRuntimeFromEnv", () => {
  it("returns false for NODE_ENV=production + VERCEL_ENV=preview", () => {
    expect(
      isProductionRuntimeFromEnv({
        NODE_ENV: "production",
        VERCEL_ENV: "preview",
      })
    ).toBe(false);
  });

  it("returns false for NODE_ENV=production + VERCEL_ENV=development", () => {
    expect(
      isProductionRuntimeFromEnv({
        NODE_ENV: "production",
        VERCEL_ENV: "development",
      })
    ).toBe(false);
  });

  it("returns true for NODE_ENV=production + VERCEL_ENV=production", () => {
    expect(
      isProductionRuntimeFromEnv({
        NODE_ENV: "production",
        VERCEL_ENV: "production",
      })
    ).toBe(true);
  });

  it("returns true for NODE_ENV=production when VERCEL_ENV is undefined", () => {
    expect(
      isProductionRuntimeFromEnv({
        NODE_ENV: "production",
      })
    ).toBe(true);
  });

  it("returns false for NODE_ENV=test when VERCEL_ENV is undefined", () => {
    expect(
      isProductionRuntimeFromEnv({
        NODE_ENV: "test",
      })
    ).toBe(false);
  });
});

describe("PENDING_CONFIRMATION_SECRET policy", () => {
  const originalVercelEnv = process.env.VERCEL_ENV;
  const originalServiceRole = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const originalPending = process.env.PENDING_CONFIRMATION_SECRET;
  const originalBootstrapEmail = process.env.PLATFORM_ADMIN_BOOTSTRAP_EMAIL;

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
    if (originalBootstrapEmail === undefined) {
      delete process.env.PLATFORM_ADMIN_BOOTSTRAP_EMAIL;
    } else {
      process.env.PLATFORM_ADMIN_BOOTSTRAP_EMAIL = originalBootstrapEmail;
    }
    vi.resetModules();
  });

  async function loadEnvModule() {
    return import("@/lib/env.server");
  }

  it("does not require PENDING_CONFIRMATION_SECRET on Preview builds", async () => {
    process.env.VERCEL_ENV = "preview";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";
    delete process.env.PENDING_CONFIRMATION_SECRET;

    const mod = await loadEnvModule();
    expect(mod.isProductionRuntime()).toBe(false);
    expect(mod.serverEnv.PENDING_CONFIRMATION_SECRET).toBeUndefined();
  });

  it("requires PENDING_CONFIRMATION_SECRET (>=32) when VERCEL_ENV is production", async () => {
    process.env.VERCEL_ENV = "production";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";
    delete process.env.PENDING_CONFIRMATION_SECRET;

    await expect(loadEnvModule()).rejects.toThrow(/PENDING_CONFIRMATION_SECRET/);
  });

  it("rejects a short secret in production", async () => {
    process.env.VERCEL_ENV = "production";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";
    process.env.PENDING_CONFIRMATION_SECRET = "too-short";

    await expect(loadEnvModule()).rejects.toThrow(/PENDING_CONFIRMATION_SECRET/);
  });

  it("accepts a production secret without falling back to the service-role key", async () => {
    process.env.VERCEL_ENV = "production";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";
    process.env.PENDING_CONFIRMATION_SECRET =
      "production-pending-confirmation-secret-value";

    const mod = await loadEnvModule();
    expect(mod.serverEnv.PENDING_CONFIRMATION_SECRET).toBe(
      "production-pending-confirmation-secret-value"
    );
    expect(mod.serverEnv.PENDING_CONFIRMATION_SECRET).not.toBe(
      mod.serverEnv.SUPABASE_SERVICE_ROLE_KEY
    );
  });

  it("allows startup when the platform admin bootstrap email is unset", async () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";
    delete process.env.PLATFORM_ADMIN_BOOTSTRAP_EMAIL;

    const mod = await loadEnvModule();
    expect(mod.readPlatformAdminBootstrapEmail()).toBeUndefined();
  });

  it("rejects an invalid platform admin bootstrap email at startup", async () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";
    process.env.PLATFORM_ADMIN_BOOTSTRAP_EMAIL = "not-an-email";

    await expect(loadEnvModule()).rejects.toThrow(
      /PLATFORM_ADMIN_BOOTSTRAP_EMAIL/
    );
  });

  it("still checks the bootstrap email when the production secret is valid", async () => {
    process.env.VERCEL_ENV = "production";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";
    process.env.PENDING_CONFIRMATION_SECRET =
      "production-pending-confirmation-secret-value";
    process.env.PLATFORM_ADMIN_BOOTSTRAP_EMAIL = "not-an-email";

    await expect(loadEnvModule()).rejects.toThrow(
      /PLATFORM_ADMIN_BOOTSTRAP_EMAIL/
    );
  });

  it("normalizes a valid platform admin bootstrap email", async () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";
    process.env.PLATFORM_ADMIN_BOOTSTRAP_EMAIL = "  Admin@Example.com ";

    const mod = await loadEnvModule();
    expect(mod.readPlatformAdminBootstrapEmail()).toBe("admin@example.com");
  });
});
