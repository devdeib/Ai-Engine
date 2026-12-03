import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthenticationError, OperationalError } from "@/lib/errors";
import { PLATFORM_SENTINEL_ORGANIZATION_ID } from "@/modules/platform-admin/audit-log";

const requirePlatformAdmin = vi.fn();
const createAdminClient = vi.fn();

vi.mock("@/modules/platform-admin/require-platform-admin", () => ({
  requirePlatformAdmin: () => requirePlatformAdmin(),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => createAdminClient(),
}));

import {
  accessibleAuditPageCount,
  listPlatformAuditEvents,
  maximumAccessibleAuditPage,
} from "@/modules/platform-admin/audit-log";

const P1 = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const E1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const E2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const P2 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const ACTOR = "11111111-1111-4111-8111-111111111111";
const TARGET = "22222222-2222-4222-8222-222222222222";
const ORG = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

type QueryResult = {
  data: unknown;
  error: { code?: string; message?: string } | null;
  count?: number | null;
};

function adminClient(options: {
  queues: Record<string, QueryResult[]>;
  rpc?: QueryResult;
}) {
  const calls: { table: string; method: string; args: unknown[] }[] = [];
  const rpcCalls: unknown[] = [];
  const from = (table: string) => {
    const result = options.queues[table]?.shift() ?? { data: [], error: null, count: 0 };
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
      rpc: async (_fn: string, args: unknown) => {
        rpcCalls.push(args);
        return options.rpc ?? { data: [], error: null };
      },
    },
  };
}

function feed() {
  return adminClient({
    queues: {
      platform_admin_events: [
        {
          data: [
            {
              id: P1,
              actor_user_id: ACTOR,
              action: "bootstrap",
              target_user_id: TARGET,
              created_at: "2026-12-03T00:00:00.000Z",
              metadata: { secret: "nope" },
            },
            {
              id: P2,
              actor_user_id: null,
              action: "bootstrap",
              target_user_id: TARGET,
              created_at: "2026-12-01T00:00:00.000Z",
            },
          ],
          error: null,
          count: 2,
        },
      ],
      organization_entitlement_events: [
        {
          data: [
            {
              id: E1,
              organization_id: ORG,
              actor_type: "platform_admin",
              actor_user_id: ACTOR,
              action: "suspend",
              from_status: "active",
              to_status: "suspended",
              from_access_source: "manual_grant",
              to_access_source: "manual_grant",
              reason: "Billing review",
              created_at: "2026-12-03T00:00:00.000Z",
              metadata: { token: "secret-token" },
            },
            {
              id: E2,
              organization_id: PLATFORM_SENTINEL_ORGANIZATION_ID,
              actor_type: "platform_admin",
              actor_user_id: null,
              action: "set_public_signup_enabled",
              from_status: null,
              to_status: null,
              from_access_source: null,
              to_access_source: null,
              reason: null,
              created_at: "2026-12-02T00:00:00.000Z",
            },
          ],
          error: null,
          count: 2,
        },
      ],
      profiles: [
        {
          data: [{ id: ACTOR, display_name: "Ada Lovelace" }],
          error: null,
        },
      ],
      organizations: [
        {
          data: [{ id: ORG, name: "Northwind Realty" }],
          error: null,
        },
      ],
    },
    rpc: {
      data: [
        {
          user_id: ACTOR,
          email: "ada@example.com",
          email_confirmed_at: "2026-12-01T10:00:00.000Z",
          encrypted_password: "secret-hash",
        },
      ],
      error: null,
    },
  });
}

describe("listPlatformAuditEvents", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requirePlatformAdmin.mockResolvedValue({
      userId: "admin-1",
      email: null,
      displayName: null,
    });
  });

  it("authorizes before using the service-role client", async () => {
    const order: string[] = [];
    requirePlatformAdmin.mockImplementation(async () => {
      order.push("auth");
      return { userId: "admin-1", email: null, displayName: null };
    });
    createAdminClient.mockImplementation(() => {
      order.push("admin");
      return feed().client;
    });

    await listPlatformAuditEvents();
    expect(order[0]).toBe("auth");
  });

  it("does not query when authorization fails", async () => {
    requirePlatformAdmin.mockRejectedValue(new AuthenticationError());
    await expect(listPlatformAuditEvents()).rejects.toBeInstanceOf(AuthenticationError);
    expect(createAdminClient).not.toHaveBeenCalled();
  });

  it("merges both sources in global order and paginates the merged stream", async () => {
    const harness = feed();
    createAdminClient.mockReturnValue(harness.client);

    const first = await listPlatformAuditEvents({ page: "1", pageSize: "2" });
    expect(first.total).toBe(4);
    expect(first.events.map((event) => event.id)).toEqual([P1, E1]);
    expect(first.events[0]).toMatchObject({
      source: "platform_admin",
      action: "bootstrap",
      actor: { displayName: "Ada Lovelace", email: "ada@example.com", emailConfirmed: true },
      target: { displayName: null, email: null, emailConfirmed: false },
    });
    expect(first.events[1]).toMatchObject({
      source: "organization_entitlement",
      action: "suspend",
      organizationName: "Northwind Realty",
      platformLevel: false,
      reason: "Billing review",
    });

    const secondHarness = feed();
    createAdminClient.mockReturnValue(secondHarness.client);
    const second = await listPlatformAuditEvents({ page: "2", pageSize: "2" });
    expect(second.events.map((event) => event.id)).toEqual([E2, P2]);
    expect(second.events[0]).toMatchObject({
      source: "organization_entitlement",
      platformLevel: true,
      organizationName: null,
      actor: null,
    });
    expect(secondHarness.calls).toContainEqual({
      table: "platform_admin_events",
      method: "range",
      args: [0, 3],
    });
    expect(secondHarness.calls).toContainEqual({
      table: "organization_entitlement_events",
      method: "range",
      args: [0, 3],
    });
    expect(secondHarness.calls).not.toContainEqual({
      table: "platform_admin_events",
      method: "range",
      args: [2, 3],
    });

    const serialized = JSON.stringify(second);
    expect(serialized).not.toContain(ACTOR);
    expect(serialized).not.toContain(TARGET);
    expect(serialized).not.toContain(PLATFORM_SENTINEL_ORGANIZATION_ID);
    expect(serialized).not.toContain("encrypted_password");
    expect(serialized).not.toContain("secret-token");
    expect(serialized).not.toContain("metadata");
    expect(
      secondHarness.calls
        .filter((call) => call.method === "select")
        .every((call) => !String(call.args[0]).includes("metadata"))
    ).toBe(true);
  });

  it("does not read company events when the source filter is platform admin", async () => {
    const harness = adminClient({
      queues: {
        platform_admin_events: [{ data: [], error: null, count: 0 }],
      },
    });
    createAdminClient.mockReturnValue(harness.client);

    const log = await listPlatformAuditEvents({ source: "platform_admin" });
    expect(log.total).toBe(0);
    expect(log.filters.source).toBe("platform_admin");
    expect(harness.calls.some((call) => call.table === "organization_entitlement_events")).toBe(
      false
    );
  });

  it("returns an empty log for an invalid organization filter without querying", async () => {
    const log = await listPlatformAuditEvents({ organizationId: "not-a-uuid" });
    expect(log).toMatchObject({ events: [], total: 0 });
    expect(createAdminClient).not.toHaveBeenCalled();
  });

  it("keeps a short log inside the accessible window", async () => {
    const harness = adminClient({
      queues: {
        platform_admin_events: [{ data: [], error: null, count: 3 }],
        organization_entitlement_events: [{ data: [], error: null, count: 1 }],
      },
    });
    createAdminClient.mockReturnValue(harness.client);

    const log = await listPlatformAuditEvents({ page: "1", pageSize: "20" });

    expect(log.total).toBe(4);
    expect(log.page).toBe(1);
    expect(log.accessiblePageCount).toBe(1);
    expect(accessibleAuditPageCount(4, 20)).toBe(1);
    expect(maximumAccessibleAuditPage(20)).toBe(50);
  });

  it("clamps a page past the fetch window without shrinking the total", async () => {
    const harness = adminClient({
      queues: {
        platform_admin_events: [{ data: [], error: null, count: 4000 }],
        organization_entitlement_events: [{ data: [], error: null, count: 4000 }],
      },
    });
    createAdminClient.mockReturnValue(harness.client);

    const log = await listPlatformAuditEvents({ page: "999", pageSize: "20" });

    expect(log.total).toBe(8000);
    expect(log.page).toBe(50);
    expect(log.accessiblePageCount).toBe(50);
    expect(harness.calls).toContainEqual({
      table: "platform_admin_events",
      method: "range",
      args: [0, 999],
    });
    expect(harness.calls).toContainEqual({
      table: "organization_entitlement_events",
      method: "range",
      args: [0, 999],
    });
  });

  it("hides database errors", async () => {
    const harness = adminClient({
      queues: {
        platform_admin_events: [
          {
            data: null,
            error: { code: "42501", message: "permission denied for table platform_admin_events" },
          },
        ],
        organization_entitlement_events: [{ data: [], error: null, count: 0 }],
      },
    });
    createAdminClient.mockReturnValue(harness.client);

    const error = await listPlatformAuditEvents().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(OperationalError);
    expect((error as OperationalError).message).not.toMatch(/permission denied/i);
  });
});

describe("audit log boundaries", () => {
  it("does not write events or use tenant queries", () => {
    const source = readFileSync(
      resolve(process.cwd(), "src/modules/platform-admin/audit-log.ts"),
      "utf8"
    );
    expect(source.indexOf("await requirePlatformAdmin()")).toBeLessThan(
      source.indexOf("createAdminClient()")
    );
    expect(source).not.toContain(".insert(");
    expect(source).not.toContain(".update(");
    expect(source).not.toContain(".delete(");
    expect(source).not.toContain("requireOrgMembership");
    expect(source).not.toContain("auth.users");
    expect(source).not.toContain("select(\"*\")");
  });
});
