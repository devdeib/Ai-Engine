import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: vi.fn(),
}));

import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { bootstrapEmailsMatch } from "@/modules/platform-admin/bootstrap-email";
import { bootstrapFirstPlatformAdmin } from "@/modules/platform-admin/bootstrap";

const SESSION_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_ID = "55555555-5555-4555-8555-555555555555";
const ALLOWLIST = "admin@example.com";
const EVENT_ID = "66666666-6666-4666-8666-666666666666";

const originalBootstrapEmail = process.env.PLATFORM_ADMIN_BOOTSTRAP_EMAIL;

function mockSession(
  user: {
    id: string;
    email?: string | null;
    email_confirmed_at?: string | null;
  } | null
) {
  vi.mocked(createClient).mockResolvedValue({
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user } }),
    },
  } as never);
}

function mockRpc(result: { data: unknown; error: { code?: string; message?: string } | null }) {
  const rpc = vi.fn().mockResolvedValue(result);
  const from = vi.fn(() => {
    throw new Error("direct table access is not allowed");
  });
  vi.mocked(createAdminClient).mockReturnValue({ rpc, from } as never);
  return { rpc, from };
}

function confirmedUser(overrides?: { id?: string; email?: string }) {
  return {
    id: overrides?.id ?? SESSION_ID,
    email: overrides?.email ?? ALLOWLIST,
    email_confirmed_at: "2026-12-02T12:00:00.000Z",
  };
}

describe("bootstrap email comparison", () => {
  it("matches normalized emails and rejects a different address", () => {
    expect(bootstrapEmailsMatch("  Admin@Example.com ", "admin@example.com")).toBe(
      true
    );
    expect(bootstrapEmailsMatch("other@example.com", "admin@example.com")).toBe(
      false
    );
  });
});

describe("bootstrapFirstPlatformAdmin", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.PLATFORM_ADMIN_BOOTSTRAP_EMAIL;
  });

  afterEach(() => {
    if (originalBootstrapEmail === undefined) {
      delete process.env.PLATFORM_ADMIN_BOOTSTRAP_EMAIL;
    } else {
      process.env.PLATFORM_ADMIN_BOOTSTRAP_EMAIL = originalBootstrapEmail;
    }
  });

  it("fails closed when the bootstrap environment variable is missing", async () => {
    mockSession(confirmedUser());
    const admin = mockRpc({ data: null, error: null });

    const result = await bootstrapFirstPlatformAdmin();

    expect(result).toEqual({
      ok: false,
      code: "BOOTSTRAP_UNAVAILABLE",
      message: "Platform admin bootstrap is unavailable.",
    });
    expect(admin.rpc).not.toHaveBeenCalled();
    expect(admin.from).not.toHaveBeenCalled();
  });

  it("fails closed when the bootstrap environment variable is blank", async () => {
    process.env.PLATFORM_ADMIN_BOOTSTRAP_EMAIL = "   ";
    mockSession(confirmedUser());
    const admin = mockRpc({ data: null, error: null });

    const result = await bootstrapFirstPlatformAdmin();

    expect(result.code).toBe("BOOTSTRAP_UNAVAILABLE");
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  it("rejects an unauthenticated caller", async () => {
    process.env.PLATFORM_ADMIN_BOOTSTRAP_EMAIL = ALLOWLIST;
    mockSession(null);
    const admin = mockRpc({ data: null, error: null });

    const result = await bootstrapFirstPlatformAdmin({
      userId: OTHER_ID,
      actorType: "platform_admin",
    });

    expect(result).toMatchObject({
      ok: false,
      code: "UNAUTHENTICATED",
    });
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  it("rejects an unconfirmed email", async () => {
    process.env.PLATFORM_ADMIN_BOOTSTRAP_EMAIL = ALLOWLIST;
    mockSession({
      id: SESSION_ID,
      email: ALLOWLIST,
      email_confirmed_at: null,
    });
    const admin = mockRpc({ data: null, error: null });

    const result = await bootstrapFirstPlatformAdmin();

    expect(result.code).toBe("EMAIL_UNCONFIRMED");
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  it("rejects a confirmed user whose email is not allowlisted", async () => {
    process.env.PLATFORM_ADMIN_BOOTSTRAP_EMAIL = "owner@example.com";
    mockSession(confirmedUser({ email: ALLOWLIST }));
    const admin = mockRpc({ data: null, error: null });

    const result = await bootstrapFirstPlatformAdmin();

    expect(result.code).toBe("BOOTSTRAP_UNAVAILABLE");
    expect(result.message).not.toContain("owner@example.com");
    expect(result.message).not.toContain(ALLOWLIST);
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  it("bootstraps the allowlisted confirmed session user through the RPC", async () => {
    process.env.PLATFORM_ADMIN_BOOTSTRAP_EMAIL = "  Admin@Example.com ";
    mockSession(confirmedUser());
    const admin = mockRpc({
      data: {
        ok: true,
        idempotent: false,
        user_id: SESSION_ID,
        event_id: EVENT_ID,
      },
      error: null,
    });

    const result = await bootstrapFirstPlatformAdmin();

    expect(result).toEqual({
      ok: true,
      code: "BOOTSTRAPPED",
      message: "Platform admin bootstrap completed.",
    });
    expect(admin.rpc).toHaveBeenCalledTimes(1);
    expect(admin.rpc).toHaveBeenCalledWith("bootstrap_first_platform_admin", {
      p_user_id: SESSION_ID,
    });
    expect(admin.from).not.toHaveBeenCalled();
  });

  it("ignores a client-supplied user id and actor type", async () => {
    process.env.PLATFORM_ADMIN_BOOTSTRAP_EMAIL = ALLOWLIST;
    mockSession(confirmedUser());
    const admin = mockRpc({
      data: {
        ok: true,
        idempotent: false,
        user_id: SESSION_ID,
        event_id: EVENT_ID,
      },
      error: null,
    });
    const formData = new FormData();
    formData.set("userId", OTHER_ID);
    formData.set("actorType", "platform_admin");
    formData.set("p_user_id", OTHER_ID);

    const result = await bootstrapFirstPlatformAdmin(formData);

    expect(result.code).toBe("BOOTSTRAPPED");
    expect(admin.rpc).toHaveBeenCalledTimes(1);
    expect(admin.rpc).toHaveBeenCalledWith("bootstrap_first_platform_admin", {
      p_user_id: SESSION_ID,
    });
    const rpcArgs = admin.rpc.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(rpcArgs).toEqual({ p_user_id: SESSION_ID });
    expect(rpcArgs).not.toHaveProperty("actorType");
    expect(rpcArgs).not.toHaveProperty("actor_type");
    expect(rpcArgs).not.toHaveProperty("userId");
  });

  it("treats a repeated bootstrap by the same admin as already complete", async () => {
    process.env.PLATFORM_ADMIN_BOOTSTRAP_EMAIL = ALLOWLIST;
    mockSession(confirmedUser());
    const admin = mockRpc({
      data: {
        ok: true,
        idempotent: true,
        user_id: SESSION_ID,
        event_id: null,
      },
      error: null,
    });

    const result = await bootstrapFirstPlatformAdmin();

    expect(result).toEqual({
      ok: true,
      code: "ALREADY_COMPLETE",
      message: "Platform admin bootstrap is already complete.",
    });
    expect(admin.rpc).toHaveBeenCalledTimes(1);
    expect(admin.from).not.toHaveBeenCalled();
  });

  it("rejects bootstrap once a different administrator already exists", async () => {
    process.env.PLATFORM_ADMIN_BOOTSTRAP_EMAIL = ALLOWLIST;
    mockSession(confirmedUser());
    const admin = mockRpc({
      data: {
        ok: false,
        error: {
          code: "ALREADY_BOOTSTRAPPED",
          message: "secret row detail user " + OTHER_ID,
        },
      },
      error: null,
    });

    const result = await bootstrapFirstPlatformAdmin();

    expect(result.code).toBe("BOOTSTRAP_UNAVAILABLE");
    expect(result.ok).toBe(false);
    expect(result.message).not.toContain(OTHER_ID);
    expect(result.message).not.toContain("secret row");
    expect(admin.from).not.toHaveBeenCalled();
  });

  it("hides database errors from the caller", async () => {
    process.env.PLATFORM_ADMIN_BOOTSTRAP_EMAIL = ALLOWLIST;
    mockSession(confirmedUser());
    mockRpc({
      data: null,
      error: {
        code: "42501",
        message: "permission denied for table platform_admins service_role key",
      },
    });

    const result = await bootstrapFirstPlatformAdmin();

    expect(result).toEqual({
      ok: false,
      code: "FAILED",
      message: "Platform admin bootstrap could not be completed.",
    });
    expect(result.message).not.toContain("service_role");
    expect(result.message).not.toContain("platform_admins");
  });
});
