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
import {
  AuthenticationError,
  AuthorizationError,
  OperationalError,
} from "@/lib/errors";
import {
  requireOrgMembership,
  requireOrgRole,
} from "@/modules/organizations/queries";
import { requirePlatformAdmin } from "@/modules/platform-admin/require-platform-admin";

const SESSION_ID = "11111111-1111-4111-8111-111111111111";
const OWNER_ID = "22222222-2222-4222-8222-222222222222";
const ORG_ADMIN_ID = "33333333-3333-4333-8333-333333333333";
const ATTACKER_ID = "44444444-4444-4444-8444-444444444444";

const UNAVAILABLE = "Platform administration is temporarily unavailable.";

function mockSession(
  user: {
    id: string;
    email?: string | null;
    app_metadata?: Record<string, unknown>;
  } | null,
  options?: {
    error?: { name?: string; message?: string; code?: string } | null;
    profile?: { display_name: string } | null;
    profileError?: { code?: string; message?: string } | null;
  }
) {
  const profileMaybeSingle = vi.fn().mockResolvedValue({
    data: options?.profile ?? null,
    error: options?.profileError ?? null,
  });
  const profileEq = vi.fn().mockReturnValue({ maybeSingle: profileMaybeSingle });
  const profileSelect = vi.fn().mockReturnValue({ eq: profileEq });
  const from = vi.fn((table: string) => {
    if (table !== "profiles") {
      throw new Error(`unexpected user-client table ${table}`);
    }
    return { select: profileSelect };
  });
  vi.mocked(createClient).mockResolvedValue({
    auth: {
      getUser: vi.fn().mockResolvedValue({
        data: { user },
        error: options?.error ?? null,
      }),
    },
    from,
  } as never);
  return { from, profileEq };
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

  it("treats a missing auth session as an authentication failure", async () => {
    mockSession(null, {
      error: {
        name: "AuthSessionMissingError",
        message: "Auth session missing!",
      },
    });
    const admin = mockPlatformAdminRead({ data: null, error: null });

    await expect(requirePlatformAdmin()).rejects.toBeInstanceOf(
      AuthenticationError
    );
    expect(admin.from).not.toHaveBeenCalled();
  });

  it("treats a session network failure as an operational error", async () => {
    mockSession(null, {
      error: {
        name: "AuthRetryableFetchError",
        message: "request to https://example.supabase.co/auth/v1/user failed",
        code: "fetch_failed",
      },
    });
    const admin = mockPlatformAdminRead({ data: null, error: null });

    await expect(requirePlatformAdmin()).rejects.toMatchObject({
      name: "OperationalError",
      message: UNAVAILABLE,
      statusCode: 500,
    });
    await expect(requirePlatformAdmin()).rejects.not.toBeInstanceOf(
      AuthorizationError
    );
    expect(admin.from).not.toHaveBeenCalled();
  });

  it("rethrows a Next.js dynamic rendering signal from createClient", async () => {
    const dynamic = new Error("Dynamic server usage: cookies");
    (dynamic as Error & { digest: string }).digest = "DYNAMIC_SERVER_USAGE";
    vi.mocked(createClient).mockRejectedValue(dynamic);
    const admin = mockPlatformAdminRead({ data: null, error: null });

    await expect(requirePlatformAdmin()).rejects.toBe(dynamic);
    expect(admin.from).not.toHaveBeenCalled();
  });

  it("treats a rejected createClient() as an operational error", async () => {
    vi.mocked(createClient).mockRejectedValue(
      new Error("cookies() was called outside a request scope")
    );
    const admin = mockPlatformAdminRead({ data: null, error: null });

    const error = await requirePlatformAdmin().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(OperationalError);
    expect(error).not.toBeInstanceOf(AuthorizationError);
    expect(error).not.toBeInstanceOf(AuthenticationError);
    expect((error as OperationalError).message).toBe(UNAVAILABLE);
    expect((error as OperationalError).message).not.toMatch(
      /cookies|request scope|supabase/i
    );
    expect(admin.from).not.toHaveBeenCalled();
  });

  it("treats a thrown session lookup as an operational error", async () => {
    vi.mocked(createClient).mockResolvedValue({
      auth: {
        getUser: vi.fn().mockRejectedValue(new Error("connect ECONNREFUSED")),
      },
    } as never);
    const admin = mockPlatformAdminRead({ data: null, error: null });

    const error = await requirePlatformAdmin().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(OperationalError);
    expect((error as OperationalError).message).toBe(UNAVAILABLE);
    expect((error as OperationalError).message).not.toMatch(/ECONNREFUSED|supabase/i);
    expect(admin.from).not.toHaveBeenCalled();
  });

  it("forbids an authenticated user with no platform_admins row", async () => {
    mockSession({ id: SESSION_ID, email: "member@example.com" });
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
    mockSession({ id: SESSION_ID, email: "admin@example.com" });
    mockPlatformAdminRead({ data: { user_id: SESSION_ID }, error: null });

    await expect(requirePlatformAdmin()).resolves.toEqual({
      userId: SESSION_ID,
      email: "admin@example.com",
      displayName: null,
    });
  });

  it("returns the session email and profile name without the service role", async () => {
    const session = mockSession(
      { id: SESSION_ID, email: " Admin@Example.com " },
      { profile: { display_name: "Platform Owner" } }
    );
    const admin = mockPlatformAdminRead({
      data: { user_id: SESSION_ID },
      error: null,
    });

    await expect(requirePlatformAdmin()).resolves.toEqual({
      userId: SESSION_ID,
      email: "Admin@Example.com",
      displayName: "Platform Owner",
    });
    expect(session.from).toHaveBeenCalledWith("profiles");
    expect(admin.tables).toEqual(["platform_admins"]);
    expect(requireOrgMembership).not.toHaveBeenCalled();
  });

  it("keeps a platform admin when the profile read fails", async () => {
    mockSession(
      { id: SESSION_ID, email: "admin@example.com" },
      { profileError: { code: "57014", message: "canceling statement due to statement timeout" } }
    );
    mockPlatformAdminRead({ data: { user_id: SESSION_ID }, error: null });

    await expect(requirePlatformAdmin()).resolves.toEqual({
      userId: SESSION_ID,
      email: "admin@example.com",
      displayName: null,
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
    ).resolves.toMatchObject({ userId: SESSION_ID });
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

  it("treats a platform admin lookup error as an operational failure", async () => {
    mockSession({ id: SESSION_ID });
    mockPlatformAdminRead({
      data: null,
      error: {
        code: "42501",
        message: "permission denied for table platform_admins",
      },
    });

    const error = await requirePlatformAdmin().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(OperationalError);
    expect(error).not.toBeInstanceOf(AuthorizationError);
    expect((error as OperationalError).message).toBe(UNAVAILABLE);
    expect((error as OperationalError).message).not.toMatch(
      /permission denied|platform_admins|42501/i
    );
  });

  it("treats a thrown platform admin query as an operational failure", async () => {
    mockSession({ id: SESSION_ID });
    vi.mocked(createAdminClient).mockReturnValue({
      from: () => {
        throw new Error("relation platform_admins does not exist");
      },
    } as never);

    const error = await requirePlatformAdmin().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(OperationalError);
    expect((error as OperationalError).message).not.toMatch(/platform_admins|relation/i);
  });
});
