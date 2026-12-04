/**
 * Service-role worker scope. The in-memory client honors eq filters and
 * ignores RLS, matching a service-role query. A row from another organization
 * is not returned when the worker filters on organization_id.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NotFoundError, TenantAccessError } from "@/lib/errors";
import type { AiExecutionJob } from "@/lib/db/types";

const ORG_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ORG_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const USER_A = "11111111-1111-4111-8111-111111111111";
const CONV_A = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const CONV_B = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const MSG_A = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const MSG_B = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const LEAD_A = "12121212-1212-4121-8121-121212121212";
const LEAD_B = "34343434-3434-4343-8343-343434343434";

type Row = Record<string, unknown>;
let tables: Record<string, Row[]>;
const jobUpdates: Row[] = [];

function seed(): void {
  jobUpdates.length = 0;
  tables = {
    conversations: [
      { id: CONV_A, organization_id: ORG_A },
      { id: CONV_B, organization_id: ORG_B },
    ],
    messages: [
      {
        id: MSG_A,
        organization_id: ORG_A,
        conversation_id: CONV_A,
        direction: "inbound",
        author_type: "human",
      },
      {
        id: MSG_B,
        organization_id: ORG_B,
        conversation_id: CONV_B,
        direction: "inbound",
        author_type: "human",
      },
    ],
    leads: [
      { id: LEAD_A, organization_id: ORG_A, first_name: "A", last_name: "Lead" },
      { id: LEAD_B, organization_id: ORG_B, first_name: "B", last_name: "Lead" },
    ],
    ai_execution_jobs: [],
  };
}

function matches(row: Row, filters: Array<[string, unknown]>): boolean {
  return filters.every(([column, value]) => row[column] === value);
}

function memoryClient() {
  return {
    from(table: string) {
      const filters: Array<[string, unknown]> = [];
      let mode: "select" | "update" = "select";
      let patch: Row | null = null;
      const builder = {
        select() {
          return builder;
        },
        update(next: Row) {
          mode = "update";
          patch = next;
          return builder;
        },
        eq(column: string, value: unknown) {
          filters.push([column, value]);
          return builder;
        },
        async maybeSingle() {
          const found = (tables[table] ?? []).filter((row) => matches(row, filters));
          return { data: found[0] ?? null, error: null };
        },
        async single() {
          const found = (tables[table] ?? []).filter((row) => matches(row, filters));
          if (found.length !== 1) {
            return { data: null, error: { message: "no row" } };
          }
          return { data: found[0], error: null };
        },
        then(resolve: (value: { error: null }) => void) {
          if (mode === "update" && table === "ai_execution_jobs") {
            jobUpdates.push({ ...(patch ?? {}), filters: [...filters] });
          }
          resolve({ error: null });
        },
      };
      return builder;
    },
  };
}

const claimAiExecutionJobs = vi.fn();
const claimChannelDeliveryJobs = vi.fn();
const processConversationMessage = vi.fn();
const deliverySend = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => memoryClient()),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => memoryClient(),
}));

vi.mock("@/modules/ai/jobs/claim", () => ({
  claimAiExecutionJobs: (...args: unknown[]) => claimAiExecutionJobs(...args),
}));

vi.mock("@/modules/channels/delivery/claim", () => ({
  claimChannelDeliveryJobs: (...args: unknown[]) => claimChannelDeliveryJobs(...args),
}));

vi.mock("@/modules/channels/adapters/registry", () => ({
  getDeliveryAdapter: () => ({ send: (...args: unknown[]) => deliverySend(...args) }),
  UnsupportedChannelError: class UnsupportedChannelError extends Error {},
}));

vi.mock("@/modules/ai/service", () => ({
  processConversationMessage: (...args: unknown[]) => processConversationMessage(...args),
}));

vi.mock("@/modules/entitlements/enforce", () => ({
  assertOrganizationEntitlement: vi.fn(async () => undefined),
}));

vi.mock("@/modules/organizations/queries", () => ({
  requireOrgMembership: vi.fn(async () => {
    throw new TenantAccessError();
  }),
}));

import { processDueAiJobs } from "@/modules/ai/jobs/worker";
import { processDueChannelDeliveryJobs } from "@/modules/channels/delivery/worker";
import type { ChannelDeliveryJob } from "@/lib/db/types";
import { getConversation } from "@/modules/conversations/queries";
import { getLead } from "@/modules/leads/queries";

function job(overrides: Partial<AiExecutionJob> = {}): AiExecutionJob {
  return {
    id: "job-1",
    organization_id: ORG_A,
    conversation_id: CONV_A,
    inbound_message_id: MSG_A,
    requested_by_user_id: USER_A,
    trigger_source: "operator",
    channel_identity_id: null,
    status: "processing",
    attempt_count: 1,
    max_attempts: 3,
    available_at: "2026-08-22T00:00:00Z",
    locked_at: "2026-08-22T00:00:01Z",
    last_error_code: null,
    created_at: "2026-08-22T00:00:00Z",
    updated_at: "2026-08-22T00:00:01Z",
    completed_at: null,
    ...overrides,
  };
}

describe("service-role AI job scope", () => {
  beforeEach(() => {
    seed();
    vi.clearAllMocks();
    processConversationMessage.mockResolvedValue({
      outcome: "skipped",
      reason: "closed",
    });
  });

  it("executes a job whose conversation and inbound message share its organization", async () => {
    claimAiExecutionJobs.mockResolvedValue([job()]);

    await processDueAiJobs({ useAdminClient: true });

    expect(processConversationMessage).toHaveBeenCalledWith(ORG_A, CONV_A, {
      kind: "operator",
      userId: USER_A,
    });
  });

  it("rejects a job whose conversation belongs to another organization", async () => {
    claimAiExecutionJobs.mockResolvedValue([
      job({ organization_id: ORG_A, conversation_id: CONV_B, inbound_message_id: MSG_A }),
    ]);

    await processDueAiJobs({ useAdminClient: true });

    expect(processConversationMessage).not.toHaveBeenCalled();
    expect(jobUpdates[0]).toEqual(
      expect.objectContaining({ status: "failed", last_error_code: "TENANT_ACCESS_DENIED" })
    );
  });

  it("rejects a job whose inbound message belongs to another conversation", async () => {
    (tables.messages ?? []).push({
      id: "abababab-abab-4aba-8aba-abababababab",
      organization_id: ORG_A,
      conversation_id: CONV_B,
      direction: "inbound",
      author_type: "human",
    });
    claimAiExecutionJobs.mockResolvedValue([
      job({
        inbound_message_id: "abababab-abab-4aba-8aba-abababababab",
      }),
    ]);

    await processDueAiJobs({ useAdminClient: true });

    expect(processConversationMessage).not.toHaveBeenCalled();
    expect(jobUpdates[0]).toEqual(
      expect.objectContaining({ status: "failed", last_error_code: "TENANT_ACCESS_DENIED" })
    );
  });

  it("rejects a job whose conversation and message are both missing", async () => {
    claimAiExecutionJobs.mockResolvedValue([
      job({
        conversation_id: "99999999-9999-4999-8999-999999999999",
        inbound_message_id: "88888888-8888-4888-8888-888888888888",
      }),
    ]);

    await processDueAiJobs({ useAdminClient: true });

    expect(processConversationMessage).not.toHaveBeenCalled();
    expect(jobUpdates[0]).toEqual(
      expect.objectContaining({ status: "failed", last_error_code: "TENANT_ACCESS_DENIED" })
    );
  });

  it("does not execute Tenant B resources for a Tenant A job", async () => {
    claimAiExecutionJobs.mockResolvedValue([
      job({
        organization_id: ORG_A,
        conversation_id: CONV_B,
        inbound_message_id: MSG_B,
      }),
    ]);

    await processDueAiJobs({ useAdminClient: true });

    expect(processConversationMessage).not.toHaveBeenCalled();
  });
});

function deliveryJob(overrides: Partial<ChannelDeliveryJob> = {}): ChannelDeliveryJob {
  return {
    id: "del-1",
    organization_id: ORG_A,
    channel_account_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01",
    message_id: MSG_A,
    status: "processing",
    attempt_count: 1,
    max_attempts: 3,
    available_at: "2026-08-27T00:00:00Z",
    locked_at: "2026-08-27T00:00:01Z",
    last_error_code: null,
    created_at: "2026-08-27T00:00:00Z",
    updated_at: "2026-08-27T00:00:01Z",
    completed_at: null,
    ...overrides,
  };
}

describe("service-role channel delivery scope", () => {
  beforeEach(() => {
    seed();
    vi.clearAllMocks();
    tables.messages = [
      {
        id: MSG_A,
        organization_id: ORG_A,
        conversation_id: CONV_A,
        direction: "outbound",
        body: "hello",
        channel_message_refs: [],
      },
      {
        id: MSG_B,
        organization_id: ORG_B,
        conversation_id: CONV_B,
        direction: "outbound",
        body: "other",
        channel_message_refs: [],
      },
    ];
  });

  it("does not deliver a message that belongs to another organization", async () => {
    claimChannelDeliveryJobs.mockResolvedValue([
      deliveryJob({ organization_id: ORG_A, message_id: MSG_B }),
    ]);

    await processDueChannelDeliveryJobs({ useAdminClient: true });

    expect(deliverySend).not.toHaveBeenCalled();
  });

  it("does not deliver when the message id does not exist", async () => {
    claimChannelDeliveryJobs.mockResolvedValue([
      deliveryJob({ message_id: "99999999-9999-4999-8999-999999999999" }),
    ]);

    await processDueChannelDeliveryJobs({ useAdminClient: true });

    expect(deliverySend).not.toHaveBeenCalled();
  });
});

describe("null user id is not an external membership bypass", () => {
  beforeEach(() => {
    seed();
  });

  it("does not return another tenant's lead or conversation when userId is null", async () => {
    await expect(getLead(LEAD_B, ORG_A, null)).rejects.toBeInstanceOf(NotFoundError);
    await expect(getConversation(ORG_A, null, CONV_B)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("still scopes a null user id to the supplied organization", async () => {
    await expect(getLead(LEAD_A, ORG_A, null)).resolves.toMatchObject({
      id: LEAD_A,
      organization_id: ORG_A,
    });
    await expect(getConversation(ORG_A, null, CONV_A)).resolves.toMatchObject({
      id: CONV_A,
      organization_id: ORG_A,
    });
  });

  it("keeps HTTP handlers on the authenticated user id", () => {
    const leadRoute = readFileSync(
      resolve(
        process.cwd(),
        "src/app/api/v1/organizations/[organizationId]/leads/[leadId]/route.ts"
      ),
      "utf8"
    );
    const conversationRoute = readFileSync(
      resolve(
        process.cwd(),
        "src/app/api/v1/organizations/[organizationId]/conversations/[conversationId]/route.ts"
      ),
      "utf8"
    );

    expect(leadRoute).toContain("getOrgContext");
    expect(leadRoute).toContain("getLead(leadId, organizationId, user.id)");
    expect(leadRoute).not.toContain("getLead(leadId, organizationId, null)");
    expect(conversationRoute).toContain("getOrgContext");
    expect(conversationRoute).toContain("user.id");
    expect(conversationRoute).not.toContain("getConversation(\n      organizationId,\n      null");
  });
});
