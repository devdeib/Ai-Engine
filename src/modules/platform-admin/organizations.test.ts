import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { AuthenticationError, AuthorizationError, OperationalError } from "@/lib/errors";

const requirePlatformAdmin = vi.fn();
const createAdminClient = vi.fn();

vi.mock("@/modules/platform-admin/require-platform-admin", () => ({
  requirePlatformAdmin: () => requirePlatformAdmin(),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => createAdminClient(),
}));

import { listPlatformOrganizations } from "@/modules/platform-admin/organizations";

const ORG_NEW = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ORG_OLD = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const OWNER_EARLY = "11111111-1111-4111-8111-111111111111";
const OWNER_LATE = "22222222-2222-4222-8222-222222222222";
const OWNER_SHARED = "33333333-3333-4333-8333-333333333333";

type QueryResult = {
  data: unknown;
  error: { code?: string; message?: string } | null;
  count?: number | null;
};

function adminClient(options: {
  queues: Record<string, QueryResult[]>;
  rpc?: QueryResult;
  counts?: QueryResult;
}) {
  const calls: { table: string; method: string; args: unknown[] }[] = [];
  const rpcCalls: { fn: string; args: unknown }[] = [];
  const from = (table: string) => {
    const result = options.queues[table]?.shift() ?? {
      data: [],
      error: null,
      count: 0,
    };
    const builder = {
      select: (...args: unknown[]) => {
        calls.push({ table, method: "select", args });
        return builder;
      },
      is: (...args: unknown[]) => {
        calls.push({ table, method: "is", args });
        return builder;
      },
      in: (...args: unknown[]) => {
        calls.push({ table, method: "in", args });
        return builder;
      },
      eq: (...args: unknown[]) => {
        calls.push({ table, method: "eq", args });
        return builder;
      },
      order: (...args: unknown[]) => {
        calls.push({ table, method: "order", args });
        return builder;
      },
      range: (...args: unknown[]) => {
        calls.push({ table, method: "range", args });
        return builder;
      },
      then: (
        resolve: (value: QueryResult) => unknown,
        reject?: (reason: unknown) => unknown
      ) => Promise.resolve(result).then(resolve, reject),
    };
    return builder;
  };
  return {
    calls,
    rpcCalls,
    client: {
      from,
      rpc: async (fn: string, args: unknown) => {
        rpcCalls.push({ fn, args });
        if (fn === "lookup_organization_member_counts") {
          return options.counts ?? { data: [], error: null };
        }
        return (
          options.rpc ?? {
            data: [],
            error: null,
          }
        );
      },
    },
  };
}

function organization(id: string, createdAt: string, deletedAt: string | null = null) {
  return {
    id,
    name: id === ORG_NEW ? "Northwind Realty" : "Older Realty",
    industry: "Real estate",
    country: "United Arab Emirates",
    city: "Dubai",
    created_at: createdAt,
    updated_at: createdAt,
    deleted_at: deletedAt,
  };
}

describe("listPlatformOrganizations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requirePlatformAdmin.mockResolvedValue({
      userId: "admin-1",
      email: "admin@example.com",
      displayName: "Platform Admin",
    });
  });

  it("does not query before platform-admin authorization", async () => {
    const harness = adminClient({ queues: { organizations: [] } });
    const order: string[] = [];
    requirePlatformAdmin.mockImplementation(async () => {
      order.push("auth");
      return {
        userId: "admin-1",
        email: null,
        displayName: null,
      };
    });
    createAdminClient.mockImplementation(() => {
      order.push("admin");
      return harness.client;
    });

    await listPlatformOrganizations();

    expect(order).toEqual(["auth", "admin"]);
  });

  it("does not use the service-role client when authorization fails", async () => {
    requirePlatformAdmin.mockRejectedValue(new AuthenticationError());

    await expect(listPlatformOrganizations()).rejects.toBeInstanceOf(
      AuthenticationError
    );
    expect(createAdminClient).not.toHaveBeenCalled();

    requirePlatformAdmin.mockRejectedValue(new AuthorizationError());
    await expect(listPlatformOrganizations()).rejects.toBeInstanceOf(
      AuthorizationError
    );
    expect(createAdminClient).not.toHaveBeenCalled();
  });

  it("returns directory rows without raw auth fields", async () => {
    const harness = adminClient({
      queues: {
        organizations: [
          {
            data: [
              organization(ORG_NEW, "2026-12-03T00:00:00.000Z"),
              organization(ORG_OLD, "2026-12-01T00:00:00.000Z"),
            ],
            error: null,
            count: 2,
          },
        ],
        organization_entitlements: [
          {
            data: [
              {
                organization_id: ORG_NEW,
                status: "suspended",
                access_source: "manual_grant",
              },
              {
                organization_id: ORG_OLD,
                status: "expired",
                access_source: "trial",
              },
            ],
            error: null,
          },
        ],
        organization_members: [
          {
            data: [
              {
                organization_id: ORG_NEW,
                user_id: OWNER_LATE,
                created_at: "2026-12-02T00:00:00.000Z",
              },
              {
                organization_id: ORG_NEW,
                user_id: OWNER_EARLY,
                created_at: "2026-12-01T00:00:00.000Z",
              },
              {
                organization_id: ORG_OLD,
                user_id: OWNER_SHARED,
                created_at: "2026-12-01T00:00:00.000Z",
              },
            ],
            error: null,
          },
        ],
        profiles: [
          {
            data: [{ id: OWNER_EARLY, display_name: "Ada Lovelace" }],
            error: null,
          },
        ],
      },
      counts: {
        data: [
          { organization_id: ORG_NEW, member_count: 4 },
          { organization_id: ORG_OLD, member_count: 1 },
        ],
        error: null,
      },
      rpc: {
        data: [
          {
            user_id: OWNER_EARLY,
            email: "ada@example.com",
            email_confirmed_at: "2026-12-01T10:00:00.000Z",
            encrypted_password: "secret-hash",
            raw_user_meta_data: { full_name: "Ada Lovelace" },
          },
          {
            user_id: OWNER_LATE,
            email: null,
            email_confirmed_at: null,
          },
        ],
        error: null,
      },
    });
    createAdminClient.mockReturnValue(harness.client);

    const directory = await listPlatformOrganizations({ page: "1", pageSize: "20" });
    const serialized = JSON.stringify(directory);

    expect(directory.total).toBe(2);
    expect(directory.organizations.map((organization) => organization.name)).toEqual([
      "Northwind Realty",
      "Older Realty",
    ]);
    expect(directory.organizations[0]).toMatchObject({
      industry: "Real estate",
      country: "United Arab Emirates",
      city: "Dubai",
      memberCount: 4,
      entitlementStatus: "suspended",
      accessSource: "manual_grant",
      suspended: true,
      deleted: false,
      additionalOwnerCount: 1,
    });
    expect(directory.organizations[0]?.owners[0]).toEqual({
      displayName: "Ada Lovelace",
      email: "ada@example.com",
      emailConfirmed: true,
      isPrimary: true,
    });
    expect(directory.organizations[0]?.owners[1]).toEqual({
      displayName: null,
      email: null,
      emailConfirmed: false,
      isPrimary: false,
    });
    expect(directory.organizations[1]).toMatchObject({
      memberCount: 1,
      entitlementStatus: "expired",
      accessSource: "trial",
      suspended: false,
      owners: [
        {
          displayName: null,
          email: null,
          emailConfirmed: false,
          isPrimary: true,
        },
      ],
    });
    expect(serialized).not.toContain(OWNER_EARLY);
    expect(serialized).not.toContain(OWNER_LATE);
    expect(serialized).not.toContain(OWNER_SHARED);
    expect(serialized).not.toContain("encrypted_password");
    expect(serialized).not.toContain("secret-hash");
    expect(serialized).not.toContain("raw_user_meta_data");
    expect(harness.rpcCalls).toEqual([
      {
        fn: "lookup_organization_member_counts",
        args: { p_organization_ids: [ORG_NEW, ORG_OLD] },
      },
      {
        fn: "lookup_auth_user_emails",
        args: { p_user_ids: [OWNER_LATE, OWNER_EARLY, OWNER_SHARED] },
      },
    ]);
    expect(harness.calls.some((call) =>
      call.args.some((arg) => typeof arg === "string" && arg.includes(".count()"))
    )).toBe(false);
    expect(harness.calls).toContainEqual({
      table: "organizations",
      method: "is",
      args: ["deleted_at", null],
    });
    expect(harness.calls).toContainEqual({
      table: "organizations",
      method: "order",
      args: ["created_at", { ascending: false }],
    });
    expect(harness.calls).toContainEqual({
      table: "organizations",
      method: "order",
      args: ["id", { ascending: false }],
    });
    expect(harness.calls).toContainEqual({
      table: "organizations",
      method: "range",
      args: [0, 19],
    });
    expect(harness.calls).toContainEqual({
      table: "organization_members",
      method: "eq",
      args: ["role", "owner"],
    });
  });

  it("chooses the earlier user id when owner membership times match", async () => {
    const harness = adminClient({
      queues: {
        organizations: [
          {
            data: [organization(ORG_NEW, "2026-12-03T00:00:00.000Z")],
            error: null,
            count: 1,
          },
        ],
        organization_entitlements: [{ data: [], error: null }],
        organization_members: [
          {
            data: [
              {
                organization_id: ORG_NEW,
                user_id: OWNER_LATE,
                created_at: "2026-12-01T00:00:00.000Z",
              },
              {
                organization_id: ORG_NEW,
                user_id: OWNER_EARLY,
                created_at: "2026-12-01T00:00:00.000Z",
              },
            ],
            error: null,
          },
        ],
        profiles: [
          {
            data: [
              { id: OWNER_EARLY, display_name: "Early Owner" },
              { id: OWNER_LATE, display_name: "Late Owner" },
            ],
            error: null,
          },
        ],
      },
      counts: {
        data: [{ organization_id: ORG_NEW, member_count: 2 }],
        error: null,
      },
      rpc: {
        data: [
          {
            user_id: OWNER_EARLY,
            email: "early@example.com",
            email_confirmed_at: null,
          },
          {
            user_id: OWNER_LATE,
            email: "late@example.com",
            email_confirmed_at: null,
          },
        ],
        error: null,
      },
    });
    createAdminClient.mockReturnValue(harness.client);

    const directory = await listPlatformOrganizations();
    expect(directory.organizations[0]?.owners.map((owner) => owner.displayName)).toEqual([
      "Early Owner",
      "Late Owner",
    ]);
    expect(directory.organizations[0]?.owners[0]?.isPrimary).toBe(true);
    expect(directory.organizations[0]?.owners[1]?.emailConfirmed).toBe(false);
  });

  it("excludes further queries when the page is empty", async () => {
    const harness = adminClient({
      queues: {
        organizations: [{ data: [], error: null, count: 0 }],
      },
    });
    createAdminClient.mockReturnValue(harness.client);

    const directory = await listPlatformOrganizations();

    expect(directory).toEqual({
      organizations: [],
      page: 1,
      pageSize: 20,
      total: 0,
    });
    expect(harness.calls.every((call) => call.table === "organizations")).toBe(true);
    expect(harness.rpcCalls).toEqual([]);
  });

  it("paginates in the database and caps the page size", async () => {
    const harness = adminClient({
      queues: {
        organizations: [{ data: [], error: null, count: 140 }],
      },
    });
    createAdminClient.mockReturnValue(harness.client);

    const directory = await listPlatformOrganizations({
      page: "2",
      pageSize: "500",
    });

    expect(directory.page).toBe(2);
    expect(directory.pageSize).toBe(100);
    expect(directory.total).toBe(140);
    expect(harness.calls).toContainEqual({
      table: "organizations",
      method: "range",
      args: [100, 199],
    });
  });

  it("uses safe defaults for invalid page input", async () => {
    const harness = adminClient({
      queues: {
        organizations: [{ data: [], error: null, count: 0 }],
      },
    });
    createAdminClient.mockReturnValue(harness.client);

    const directory = await listPlatformOrganizations({
      page: "0",
      pageSize: "abc",
    });

    expect(directory.page).toBe(1);
    expect(directory.pageSize).toBe(20);
    expect(harness.calls).toContainEqual({
      table: "organizations",
      method: "range",
      args: [0, 19],
    });
  });

  it("hides database errors from the caller", async () => {
    const harness = adminClient({
      queues: {
        organizations: [
          {
            data: null,
            error: {
              code: "42501",
              message: "permission denied for table organizations",
            },
          },
        ],
      },
    });
    createAdminClient.mockReturnValue(harness.client);

    const error = await listPlatformOrganizations().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(OperationalError);
    expect((error as OperationalError).message).toBe(
      "Platform administration is temporarily unavailable."
    );
    expect((error as OperationalError).message).not.toMatch(/permission denied|organizations/i);
    expect(harness.rpcCalls).toEqual([]);
  });

  it("marks a deleted row when the database returns one", async () => {
    const harness = adminClient({
      queues: {
        organizations: [
          {
            data: [
              organization(ORG_NEW, "2026-12-03T00:00:00.000Z", "2026-12-04T00:00:00.000Z"),
            ],
            error: null,
            count: 1,
          },
        ],
        organization_entitlements: [
          {
            data: [
              {
                organization_id: ORG_NEW,
                status: "active",
                access_source: "manual_grant",
              },
            ],
            error: null,
          },
        ],
        organization_members: [{ data: [], error: null }],
      },
      counts: { data: [], error: null },
    });
    createAdminClient.mockReturnValue(harness.client);

    const directory = await listPlatformOrganizations();
    expect(directory.organizations[0]?.deleted).toBe(true);
    expect(directory.organizations[0]?.memberCount).toBe(0);
    expect(directory.organizations[0]?.suspended).toBe(false);
    expect(directory.organizations[0]?.entitlementStatus).toBe("active");
    expect(harness.rpcCalls).toEqual([
      {
        fn: "lookup_organization_member_counts",
        args: { p_organization_ids: [ORG_NEW] },
      },
    ]);
  });
});

describe("platform admin organization boundaries", () => {
  it("keeps tenant organization queries unchanged", () => {
    const queries = readFileSync(
      resolve(process.cwd(), "src/modules/organizations/queries.ts"),
      "utf8"
    );
    const directory = readFileSync(
      resolve(process.cwd(), "src/modules/platform-admin/organizations.ts"),
      "utf8"
    );
    const migration = readFileSync(
      resolve(
        process.cwd(),
        "supabase/migrations/20261203120000_lookup_auth_user_emails.sql"
      ),
      "utf8"
    );

    expect(queries).not.toContain("lookup_auth_user_emails");
    expect(queries).not.toContain("lookup_organization_member_counts");
    expect(queries).not.toContain("createAdminClient");
    expect(queries).not.toContain("requirePlatformAdmin");
    expect(directory).toContain('import "server-only"');
    expect(directory.indexOf("await requirePlatformAdmin()")).toBeLessThan(
      directory.indexOf("createAdminClient()")
    );
    expect(directory).not.toContain("requireOrgMembership");
    expect(directory).not.toContain("getOrganization(");
    expect(directory).not.toContain("getOrganizationMembers");
    expect(directory).not.toContain("getOrgContext");
    expect(directory).not.toContain("listUsers");
    expect(directory).not.toContain("auth.admin");
    expect(directory).not.toContain("user_id.count()");
    expect(directory).toContain("lookup_organization_member_counts");
    const countMigration = readFileSync(
      resolve(
        process.cwd(),
        "supabase/migrations/20261203130000_lookup_organization_member_counts.sql"
      ),
      "utf8"
    );
    expect(countMigration).toContain("SECURITY INVOKER");
    expect(countMigration).not.toContain("SECURITY DEFINER");
    expect(countMigration).toContain(
      "GRANT EXECUTE ON FUNCTION public.lookup_organization_member_counts(UUID[]) TO service_role"
    );
    expect(countMigration).toContain(
      "REVOKE ALL ON FUNCTION public.lookup_organization_member_counts(UUID[]) FROM authenticated"
    );
    expect(migration).toContain("SECURITY DEFINER");
    expect(migration).toContain("SET search_path = pg_catalog, pg_temp");
    expect(migration).toContain("GRANT EXECUTE ON FUNCTION public.lookup_auth_user_emails(UUID[]) TO service_role");
    expect(migration).toContain("REVOKE ALL ON FUNCTION public.lookup_auth_user_emails(UUID[]) FROM authenticated");
    expect(migration).not.toContain("encrypted_password");
    expect(migration).not.toContain("EXECUTE format");
  });
});
