/**
 * Application-level tenant isolation.
 *
 * The in-memory client applies the filters the domain functions actually send.
 * If a query drops organization_id, a row from the other tenant is returned
 * and the test fails. This does not execute PostgreSQL RLS.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NotFoundError, TenantAccessError } from "@/lib/errors";

const ORG_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ORG_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const LEAD_A = "aaaaaaaa-0000-4000-8000-00000000000a";
const LEAD_B = "bbbbbbbb-0000-4000-8000-00000000000b";
const CONV_A = "cccccccc-0000-4000-8000-00000000000a";
const CONV_B = "cccccccc-0000-4000-8000-00000000000b";
const MSG_A = "dddddddd-0000-4000-8000-00000000000a";
const MSG_B = "dddddddd-0000-4000-8000-00000000000b";

type Row = Record<string, unknown>;

const membership = new Map<string, Set<string>>([
  [USER_A, new Set([ORG_A])],
  [USER_B, new Set([ORG_B])],
]);

let tables: Record<string, Row[]>;

function seed(): void {
  tables = {
    leads: [
      {
        id: LEAD_A,
        organization_id: ORG_A,
        first_name: "Tenant",
        last_name: "A",
        company_name: "Company A",
      },
      {
        id: LEAD_B,
        organization_id: ORG_B,
        first_name: "Tenant",
        last_name: "B",
        company_name: "Company B",
      },
    ],
    conversations: [
      {
        id: CONV_A,
        organization_id: ORG_A,
        lead_id: LEAD_A,
        channel: "in_app",
        status: "open",
        lead: {
          id: LEAD_A,
          first_name: "Tenant",
          last_name: "A",
          company_name: "Company A",
        },
      },
      {
        id: CONV_B,
        organization_id: ORG_B,
        lead_id: LEAD_B,
        channel: "in_app",
        status: "open",
        lead: {
          id: LEAD_B,
          first_name: "Tenant",
          last_name: "B",
          company_name: "Company B",
        },
      },
    ],
    messages: [
      {
        id: MSG_A,
        organization_id: ORG_A,
        conversation_id: CONV_A,
        direction: "inbound",
        body: "message-a",
      },
      {
        id: MSG_B,
        organization_id: ORG_B,
        conversation_id: CONV_B,
        direction: "inbound",
        body: "message-b",
      },
    ],
  };
}

function matches(row: Row, filters: Array<[string, unknown]>): boolean {
  return filters.every(([column, value]) => row[column] === value);
}

function memoryClient() {
  return {
    from(table: string) {
      const filters: Array<[string, unknown]> = [];
      let pendingUpdate: Row | null = null;
      let mode: "select" | "update" | "delete" = "select";
      const builder = {
        select() {
          return builder;
        },
        update(patch: Row) {
          mode = "update";
          pendingUpdate = patch;
          return builder;
        },
        delete() {
          mode = "delete";
          return builder;
        },
        eq(column: string, value: unknown) {
          filters.push([column, value]);
          return builder;
        },
        order() {
          return builder;
        },
        range() {
          const data = (tables[table] ?? []).filter((row) => matches(row, filters));
          return Promise.resolve({ data, error: null });
        },
        async single() {
          const found = (tables[table] ?? []).filter((row) => matches(row, filters));
          if (mode === "update") {
            if (found.length !== 1) {
              return { data: null, error: { message: "no row" } };
            }
            Object.assign(found[0]!, pendingUpdate);
            return { data: found[0], error: null };
          }
          if (found.length !== 1) {
            return { data: null, error: { message: "no row" } };
          }
          return { data: found[0], error: null };
        },
        then(
          resolve: (value: { data: Row[] | null; error: { message: string } | null }) => unknown,
          reject?: (reason: unknown) => unknown
        ) {
          try {
            const found = (tables[table] ?? []).filter((row) => matches(row, filters));
            if (mode === "delete") {
              tables[table] = (tables[table] ?? []).filter((row) => !matches(row, filters));
              resolve({ data: found.map((row) => ({ id: row.id })), error: null });
              return;
            }
            resolve({ data: found, error: null });
          } catch (error) {
            reject?.(error);
          }
        },
      };
      return builder;
    },
  };
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => memoryClient()),
}));

vi.mock("@/modules/organizations/queries", () => ({
  requireOrgMembership: vi.fn(async (organizationId: string, userId: string) => {
    if (!membership.get(userId)?.has(organizationId)) {
      throw new TenantAccessError();
    }
    return { organization_id: organizationId, user_id: userId, role: "owner" };
  }),
  isMemberOfOrg: vi.fn(async (organizationId: string, userId: string) =>
    membership.get(userId)?.has(organizationId) ?? false
  ),
}));

vi.mock("@/modules/entitlements/enforce", () => ({
  assertOrganizationEntitlement: vi.fn(async () => undefined),
}));

import { deleteLead, updateLead } from "@/modules/leads/actions";
import { getLead, listLeads } from "@/modules/leads/queries";
import { updateConversation } from "@/modules/conversations/actions";
import {
  getConversation,
  listConversationMessages,
  listConversations,
} from "@/modules/conversations/queries";

describe("application tenant isolation", () => {
  beforeEach(() => {
    seed();
  });

  it("returns only the caller's organization from each side", async () => {
    const leadsA = await listLeads(ORG_A, USER_A);
    const leadsB = await listLeads(ORG_B, USER_B);
    expect(leadsA.map((lead) => lead.id)).toEqual([LEAD_A]);
    expect(leadsB.map((lead) => lead.id)).toEqual([LEAD_B]);

    const conversationsA = await listConversations(ORG_A, USER_A);
    const conversationsB = await listConversations(ORG_B, USER_B);
    expect(conversationsA.map((conversation) => conversation.id)).toEqual([CONV_A]);
    expect(conversationsB.map((conversation) => conversation.id)).toEqual([CONV_B]);
  });

  it("rejects a missing organization membership before reading data", async () => {
    await expect(listLeads(ORG_B, USER_A)).rejects.toBeInstanceOf(TenantAccessError);
    await expect(listConversations(ORG_A, USER_B)).rejects.toBeInstanceOf(
      TenantAccessError
    );
    expect(tables.leads).toHaveLength(2);
  });

  it("denies direct lead ids across both tenants", async () => {
    await expect(getLead(LEAD_A, ORG_B, USER_B)).rejects.toBeInstanceOf(NotFoundError);
    await expect(getLead(LEAD_B, ORG_A, USER_A)).rejects.toBeInstanceOf(NotFoundError);
    await expect(getLead(LEAD_A, ORG_A, USER_A)).resolves.toMatchObject({ id: LEAD_A });
    await expect(getLead(LEAD_B, ORG_B, USER_B)).resolves.toMatchObject({ id: LEAD_B });
  });

  it("denies cross-tenant lead updates and deletes", async () => {
    await expect(
      updateLead(LEAD_A, ORG_B, USER_B, { first_name: "Stolen" })
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(deleteLead(LEAD_B, ORG_A, USER_A)).rejects.toBeInstanceOf(NotFoundError);
    expect((tables.leads ?? []).find((lead) => lead.id === LEAD_A)?.first_name).toBe("Tenant");
    expect((tables.leads ?? []).find((lead) => lead.id === LEAD_B)).toBeDefined();
  });

  it("denies direct conversation and message ids across both tenants", async () => {
    await expect(getConversation(ORG_B, USER_B, CONV_A)).rejects.toBeInstanceOf(
      NotFoundError
    );
    await expect(getConversation(ORG_A, USER_A, CONV_B)).rejects.toBeInstanceOf(
      NotFoundError
    );
    await expect(listConversationMessages(ORG_B, USER_B, CONV_A)).rejects.toBeInstanceOf(
      NotFoundError
    );
    await expect(listConversationMessages(ORG_A, USER_A, CONV_B)).rejects.toBeInstanceOf(
      NotFoundError
    );

    const ownMessages = await listConversationMessages(ORG_A, USER_A, CONV_A);
    expect(ownMessages.map((message) => message.body)).toEqual(["message-a"]);
  });

  it("denies a cross-tenant conversation update", async () => {
    await expect(
      updateConversation(ORG_B, USER_B, CONV_A, { status: "closed" })
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(
      (tables.conversations ?? []).find((conversation) => conversation.id === CONV_A)?.status
    ).toBe("open");
  });

  it("rejects an unknown organization id", async () => {
    await expect(
      getLead(LEAD_A, "00000000-0000-4000-8000-000000000099", USER_A)
    ).rejects.toBeInstanceOf(TenantAccessError);
  });
});
