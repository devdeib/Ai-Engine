import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthenticationError, OperationalError } from "@/lib/errors";

const requirePlatformAdmin = vi.fn();
const createAdminClient = vi.fn();

vi.mock("@/modules/platform-admin/require-platform-admin", () => ({
  requirePlatformAdmin: () => requirePlatformAdmin(),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => createAdminClient(),
}));

import { getPlatformOrganizationDetails } from "@/modules/platform-admin/organization-details";

const ORG_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OWNER_A = "11111111-1111-4111-8111-111111111111";
const OWNER_B = "22222222-2222-4222-8222-222222222222";
const AGENT = "33333333-3333-4333-8333-333333333333";
const GRANTER = "44444444-4444-4444-8444-444444444444";

type QueryResult = {
  data: unknown;
  error: { code?: string; message?: string } | null;
  count?: number | null;
};

function adminClient(options: {
  queues: Record<string, QueryResult[]>;
  rpc?: Record<string, QueryResult>;
}) {
  const calls: { table: string; method: string; args: unknown[] }[] = [];
  const rpcCalls: { fn: string; args: unknown }[] = [];
  const from = (table: string) => {
    const queued = options.queues[table]?.shift();
    const result = queued ?? { data: null, error: null, count: 0 };
    const builder = {
      select: (...args: unknown[]) => {
        calls.push({ table, method: "select", args });
        return builder;
      },
      eq: (...args: unknown[]) => {
        calls.push({ table, method: "eq", args });
        return builder;
      },
      in: (...args: unknown[]) => {
        calls.push({ table, method: "in", args });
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
      maybeSingle: () => Promise.resolve(result),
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
        return options.rpc?.[fn] ?? { data: [], error: null };
      },
    },
  };
}

function organizationQueue(deletedAt: string | null = null): QueryResult {
  return {
    data: {
      name: "Northwind Realty",
      slug: "northwind",
      industry: "Real estate",
      country: "United Arab Emirates",
      city: "Dubai",
      website: "https://northwind.example",
      description: "Coastal homes",
      created_at: "2026-12-01T00:00:00.000Z",
      updated_at: "2026-12-03T00:00:00.000Z",
      deleted_at: deletedAt,
    },
    error: null,
  };
}

describe("getPlatformOrganizationDetails", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requirePlatformAdmin.mockResolvedValue({
      userId: "admin-1",
      email: "admin@example.com",
      displayName: "Platform Admin",
    });
  });

  it("does not create the service-role client before authorization", async () => {
    const order: string[] = [];
    requirePlatformAdmin.mockImplementation(async () => {
      order.push("auth");
      return { userId: "admin-1", email: null, displayName: null };
    });
    createAdminClient.mockImplementation(() => {
      order.push("admin");
      return adminClient({ queues: {} }).client;
    });

    await getPlatformOrganizationDetails("not-a-uuid");
    expect(order).toEqual(["auth"]);
    expect(createAdminClient).not.toHaveBeenCalled();
  });

  it("does not query when the caller is not a platform admin", async () => {
    requirePlatformAdmin.mockRejectedValue(new AuthenticationError());
    await expect(getPlatformOrganizationDetails(ORG_ID)).rejects.toBeInstanceOf(
      AuthenticationError
    );
    expect(createAdminClient).not.toHaveBeenCalled();
  });

  it("rejects an invalid organization id without querying", async () => {
    const result = await getPlatformOrganizationDetails("not-a-uuid");
    expect(result).toEqual({ status: "invalid" });
    expect(createAdminClient).not.toHaveBeenCalled();
  });

  it("reports a missing organization", async () => {
    const harness = adminClient({
      queues: {
        organizations: [{ data: null, error: null }],
      },
    });
    createAdminClient.mockReturnValue(harness.client);

    await expect(getPlatformOrganizationDetails(ORG_ID)).resolves.toEqual({
      status: "missing",
    });
    expect(harness.rpcCalls).toEqual([]);
    expect(harness.calls.some((call) => call.table !== "organizations")).toBe(false);
  });

  it("returns members, entitlement, and newest events without auth secrets", async () => {
    const harness = adminClient({
      queues: {
        organizations: [organizationQueue()],
        organization_members: [
          {
            data: [
              {
                user_id: AGENT,
                role: "agent",
                created_at: "2026-12-02T00:00:00.000Z",
              },
              {
                user_id: OWNER_B,
                role: "owner",
                created_at: "2026-12-02T00:00:00.000Z",
              },
              {
                user_id: OWNER_A,
                role: "owner",
                created_at: "2026-12-01T00:00:00.000Z",
              },
            ],
            error: null,
          },
        ],
        organization_entitlements: [
          {
            data: {
              status: "suspended",
              access_source: "manual_grant",
              expires_at: null,
              suspended_at: "2026-12-04T00:00:00.000Z",
              suspended_reason: "Billing review",
              reactivated_at: null,
              granted_by_user_id: GRANTER,
              notes: "auto free access on signup",
              metadata: { secret: "do-not-show" },
            },
            error: null,
          },
        ],
        organization_entitlement_events: [
          {
            data: [
              {
                action: "suspend",
                actor_type: "platform_admin",
                from_status: "active",
                to_status: "suspended",
                from_access_source: "manual_grant",
                to_access_source: "manual_grant",
                reason: "Billing review",
                created_at: "2026-12-04T00:00:00.000Z",
                metadata: { token: "secret-token" },
                actor_user_id: GRANTER,
              },
              {
                action: "grant_manual",
                actor_type: "signup",
                from_status: null,
                to_status: "active",
                from_access_source: null,
                to_access_source: "manual_grant",
                reason: "auto free access on signup",
                created_at: "2026-12-01T00:00:00.000Z",
              },
            ],
            error: null,
            count: 2,
          },
        ],
        profiles: [
          {
            data: [
              { id: OWNER_A, display_name: "Ada Lovelace" },
              { id: GRANTER, display_name: "Grantor" },
            ],
            error: null,
          },
        ],
      },
      rpc: {
        lookup_organization_member_counts: {
          data: [{ organization_id: ORG_ID, member_count: 3 }],
          error: null,
        },
        lookup_auth_user_emails: {
          data: [
            {
              user_id: OWNER_A,
              email: "ada@example.com",
              email_confirmed_at: "2026-12-01T10:00:00.000Z",
              encrypted_password: "secret-hash",
            },
            {
              user_id: OWNER_B,
              email: null,
              email_confirmed_at: null,
            },
          ],
          error: null,
        },
      },
    });
    createAdminClient.mockReturnValue(harness.client);

    const result = await getPlatformOrganizationDetails(ORG_ID);
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;

    expect(result.details.deleted).toBe(false);
    expect(result.details.members.map((member) => member.role)).toEqual([
      "owner",
      "owner",
      "agent",
    ]);
    expect(result.details.members[0]).toMatchObject({
      displayName: "Ada Lovelace",
      email: "ada@example.com",
      emailConfirmed: true,
    });
    expect(result.details.members[1]).toMatchObject({
      displayName: null,
      email: null,
      emailConfirmed: false,
    });
    expect(result.details.entitlement).toMatchObject({
      status: "suspended",
      accessSource: "manual_grant",
      suspendedReason: "Billing review",
      notes: "auto free access on signup",
      grantedBy: {
        displayName: "Grantor",
        email: null,
        emailConfirmed: false,
      },
    });
    expect(result.details.entitlementEvents.map((event) => event.action)).toEqual([
      "suspend",
      "grant_manual",
    ]);
    expect(result.details.memberCount).toBe(3);
    expect(result.details.membersTruncated).toBe(false);
    expect(result.details.eventsTruncated).toBe(false);

    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain(OWNER_A);
    expect(serialized).not.toContain(OWNER_B);
    expect(serialized).not.toContain(AGENT);
    expect(serialized).not.toContain(GRANTER);
    expect(serialized).not.toContain("encrypted_password");
    expect(serialized).not.toContain("secret-hash");
    expect(serialized).not.toContain("secret-token");
    expect(serialized).not.toContain("metadata");
    expect(serialized).not.toContain("actor_user_id");

    expect(harness.rpcCalls).toEqual([
      {
        fn: "lookup_organization_member_counts",
        args: { p_organization_ids: [ORG_ID] },
      },
      {
        fn: "lookup_auth_user_emails",
        args: { p_user_ids: [AGENT, OWNER_B, OWNER_A, GRANTER] },
      },
    ]);
    expect(
      harness.calls.filter((call) => call.table === "profiles" && call.method === "in")
    ).toHaveLength(1);
    expect(harness.calls).toContainEqual({
      table: "organization_entitlement_events",
      method: "order",
      args: ["created_at", { ascending: false }],
    });
    expect(harness.calls).toContainEqual({
      table: "organization_members",
      method: "range",
      args: [0, 99],
    });
    expect(harness.calls).toContainEqual({
      table: "organization_entitlement_events",
      method: "range",
      args: [0, 49],
    });
    const eventSelect = harness.calls.find(
      (call) =>
        call.table === "organization_entitlement_events" && call.method === "select"
    );
    expect(String(eventSelect?.args[0])).not.toContain("metadata");
    expect(String(eventSelect?.args[0])).not.toContain("actor_user_id");
  });

  it("handles a deleted organization with no entitlement and no events", async () => {
    const harness = adminClient({
      queues: {
        organizations: [organizationQueue("2026-12-05T00:00:00.000Z")],
        organization_members: [{ data: [], error: null }],
        organization_entitlements: [{ data: null, error: null }],
        organization_entitlement_events: [{ data: [], error: null, count: 0 }],
      },
      rpc: {
        lookup_organization_member_counts: { data: [], error: null },
      },
    });
    createAdminClient.mockReturnValue(harness.client);

    const result = await getPlatformOrganizationDetails(ORG_ID);
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.details.deleted).toBe(true);
    expect(result.details.entitlement).toBeNull();
    expect(result.details.entitlementEvents).toEqual([]);
    expect(result.details.members).toEqual([]);
    expect(result.details.memberCount).toBe(0);
    expect(harness.rpcCalls.map((call) => call.fn)).toEqual([
      "lookup_organization_member_counts",
    ]);
  });

  it("hides database errors", async () => {
    const harness = adminClient({
      queues: {
        organizations: [
          {
            data: null,
            error: { code: "42501", message: "permission denied for table organizations" },
          },
        ],
      },
    });
    createAdminClient.mockReturnValue(harness.client);

    const error = await getPlatformOrganizationDetails(ORG_ID).catch(
      (caught: unknown) => caught
    );
    expect(error).toBeInstanceOf(OperationalError);
    expect((error as OperationalError).message).toBe(
      "Platform administration is temporarily unavailable."
    );
    expect((error as OperationalError).message).not.toMatch(/permission denied/i);
  });
});

describe("organization details boundaries", () => {
  it("does not write and does not use tenant organization queries", () => {
    const source = readFileSync(
      resolve(process.cwd(), "src/modules/platform-admin/organization-details.ts"),
      "utf8"
    );
    const tenant = readFileSync(
      resolve(process.cwd(), "src/modules/organizations/queries.ts"),
      "utf8"
    );
    expect(source.indexOf("await requirePlatformAdmin()")).toBeLessThan(
      source.indexOf("createAdminClient()")
    );
    expect(source).not.toContain(".insert(");
    expect(source).not.toContain(".update(");
    expect(source).not.toContain(".delete(");
    expect(source).not.toContain("select(\"*\")");
    expect(source).not.toContain("requireOrgMembership");
    expect(source).not.toContain("getOrganization(");
    expect(source).not.toContain("auth.users");
    expect(tenant).not.toContain("getPlatformOrganizationDetails");
  });
});
