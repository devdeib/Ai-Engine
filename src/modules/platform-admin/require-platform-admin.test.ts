import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: vi.fn(),
}));

vi.mock("@/modules/organizations/queries", () => ({
  requireOrgMembership: vi.fn(),
  requireOrgRole: vi.fn(),
}));

import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { AuthenticationError, AuthorizationError } from "@/lib/errors";
import {
  requireOrgMembership,
  requireOrgRole,
} from "@/modules/organizations/queries";
import { requirePlatformAdmin } from "@/modules/platform-admin/require-platform-admin";

const SESSION_ID = "11111111-1111-4111-8111-111111111111";
const OWNER_ID = "22222222-2222-4222-8222-222222222222";
const ORG_ADMIN_ID = "33333333-3333-4333-8333-333333333333";
const ATTACKER_ID = "44444444-4444-4444-8444-444444444444";

function mockSession(
  user: { id: string; app_metadata?: Record<string, unknown> } | null
) {
  vi.mocked(createClient).mockResolvedValue({
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user } }),
    },
  } as never);
}

function mockPlatformAdminRead(result: {
  data: { user_id: string } | null;
  error: { code?: string; message?: string } | null;
}) {
  const tables: string[] = [];
  const eq = vi.fn().mockReturnValue({
    maybeSingle: vi.fn().mockResolvedValue(result),
  });
  const select = vi.fn().mockReturnValue({ eq });
  const from = vi.fn((table: string) => {
    tables.push(table);
    return { select };
  });
  vi.mocked(createAdminClient).mockReturnValue({ from } as never);
  return { tables, eq, from };
}

describe("requirePlatformAdmin", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects an unauthenticated request", async () => {
    mockSession(null);
    const admin = mockPlatformAdminRead({ data: null, error: null });

    await expect(requirePlatformAdmin()).rejects.toBeInstanceOf(
      AuthenticationError
    );
    expect(admin.from).not.toHaveBeenCalled();
  });

  it("forbids an authenticated user with no platform_admins row", async () => {
    mockSession({ id: SESSION_ID });
    const admin = mockPlatformAdminRead({ data: null, error: null });

    await expect(requirePlatformAdmin()).rejects.toMatchObject({
      name: "AuthorizationError",
      code: "FORBIDDEN",
      statusCode: 403,
    });
    expect(admin.eq).toHaveBeenCalledWith("user_id", SESSION_ID);
    expect(admin.tables).toEqual(["platform_admins"]);
  });

  it("forbids an organization owner who has no platform_admins row", async () => {
    mockSession({
      id: OWNER_ID,
      app_metadata: { role: "owner" },
    });
    const admin = mockPlatformAdminRead({ data: null, error: null });

    await expect(requirePlatformAdmin()).rejects.toBeInstanceOf(
      AuthorizationError
    );
    expect(admin.tables).toEqual(["platform_admins"]);
    expect(admin.tables).not.toContain("organization_members");
    expect(requireOrgMembership).not.toHaveBeenCalled();
    expect(requireOrgRole).not.toHaveBeenCalled();
  });

  it("forbids an organization admin who has no platform_admins row", async () => {
    mockSession({
      id: ORG_ADMIN_ID,
      app_metadata: { role: "admin" },
    });
    const admin = mockPlatformAdminRead({ data: null, error: null });

    await expect(requirePlatformAdmin()).rejects.toBeInstanceOf(
      AuthorizationError
    );
    expect(admin.eq).toHaveBeenCalledWith("user_id", ORG_ADMIN_ID);
    expect(requireOrgRole).not.toHaveBeenCalled();
    expect(requireOrgMembership).not.toHaveBeenCalled();
  });

  it("allows a session user with a matching platform_admins row", async () => {
    mockSession({ id: SESSION_ID });
    mockPlatformAdminRead({ data: { user_id: SESSION_ID }, error: null });

    await expect(requirePlatformAdmin()).resolves.toEqual({
      userId: SESSION_ID,
    });
  });

  it("does not accept a user id argument", async () => {
    mockSession({ id: SESSION_ID });
    const admin = mockPlatformAdminRead({
      data: { user_id: SESSION_ID },
      error: null,
    });

    expect(requirePlatformAdmin).toHaveLength(0);
    await expect(
      (
        requirePlatformAdmin as (userId?: string) => Promise<{ userId: string }>
      )(ATTACKER_ID)
    ).resolves.toEqual({ userId: SESSION_ID });
    expect(admin.eq).toHaveBeenCalledTimes(1);
    expect(admin.eq).toHaveBeenCalledWith("user_id", SESSION_ID);
    expect(admin.eq).not.toHaveBeenCalledWith("user_id", ATTACKER_ID);
  });

  it("uses only the authenticated session user id", async () => {
    mockSession({ id: SESSION_ID });
    const admin = mockPlatformAdminRead({
      data: { user_id: ATTACKER_ID },
      error: null,
    });

    await expect(requirePlatformAdmin()).rejects.toBeInstanceOf(
      AuthorizationError
    );
    expect(admin.eq).toHaveBeenCalledWith("user_id", SESSION_ID);
  });

  it("fails closed when the platform admin lookup errors", async () => {
    mockSession({ id: SESSION_ID });
    mockPlatformAdminRead({
      data: null,
      error: { code: "42501", message: "permission denied for table platform_admins" },
    });

    await expect(requirePlatformAdmin()).rejects.toBeInstanceOf(
      AuthorizationError
    );
  });
});
