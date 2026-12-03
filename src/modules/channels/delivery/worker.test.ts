/**
 * Channel delivery worker tests. Delivery is not an AI execution authority.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { OperationalError, TenantAccessError } from "@/lib/errors";
import type { ChannelDeliveryJob } from "@/lib/db/types";

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(),
}));
vi.mock("@/modules/entitlements/enforce", () => ({
  assertOrganizationEntitlement: vi.fn(async () => undefined),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: vi.fn(() => ({ role: "service" })),
}));
vi.mock("@/lib/supabase/client-override", () => ({
  runWithSupabaseClientOverride: vi.fn(
    async (_client: unknown, fn: () => Promise<number>) => fn()
  ),
}));
vi.mock("@/modules/channels/delivery/claim", () => ({
  claimChannelDeliveryJobs: vi.fn(),
}));
vi.mock("@/modules/channels/adapters/registry", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/modules/channels/adapters/registry")>();
  return {
    ...actual,
    getDeliveryAdapter: vi.fn(),
  };
});
vi.mock("@/modules/ai/service", () => ({
  processConversationMessage: vi.fn(),
}));
vi.mock("@/modules/ai/execution/execute", () => ({
  executeFromRecommendation: vi.fn(),
}));
vi.mock("@/modules/ai/handoff", () => ({
  escalateToHuman: vi.fn(),
  pauseAI: vi.fn(),
  resumeAI: vi.fn(),
}));
vi.mock("@/lib/logger", () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

import { logger } from "@/lib/logger";
import { finalizeLatencyTrace, startLatencyTrace } from "@/lib/latency-trace";
import { createClient } from "@/lib/supabase/server";
import { claimChannelDeliveryJobs } from "@/modules/channels/delivery/claim";
import {
  getDeliveryAdapter,
  UnsupportedChannelError,
} from "@/modules/channels/adapters/registry";
import { processConversationMessage } from "@/modules/ai/service";
import { executeFromRecommendation } from "@/modules/ai/execution/execute";
import { escalateToHuman, pauseAI, resumeAI } from "@/modules/ai/handoff";
import { processDueChannelDeliveryJobs } from "@/modules/channels/delivery/worker";
import { assertOrganizationEntitlement } from "@/modules/entitlements/enforce";
import type { ChannelDeliveryAdapter } from "@/modules/channels/adapters/types";

const ORG_A = "aaaaaaaa-0000-0000-0000-000000000001";
const ACCOUNT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const IDENTITY_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const MSG_1 = "22222222-0000-4000-8000-0000000000bb";
const INBOUND_ID = "11111111-1111-4111-8111-111111111111";
const DEST = "+9745550001";
const BODY = "Hello";

function makeJob(overrides: Partial<ChannelDeliveryJob> = {}): ChannelDeliveryJob {
  return {
    id: "del-1",
    organization_id: ORG_A,
    channel_account_id: ACCOUNT_ID,
    message_id: MSG_1,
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

function mockDeliveryScope(
  existingRef: {
    delivery_status: string | null;
    provider_message_id: string | null;
    channel_identity_id?: string;
    organization_id?: string;
    identity_organization_id?: string;
  } | null = {
    delivery_status: "queued",
    provider_message_id: null,
    channel_identity_id: IDENTITY_ID,
  },
  options?: {
    refUpdateError?: { code: string } | null;
    embedError?: { code: string; message: string } | null;
  }
) {
  const refPatches: Record<string, unknown>[] = [];
  const jobPatches: Record<string, unknown>[] = [];
  const messageInserts: unknown[] = [];
  const writeOrder: string[] = [];
  let messageReads = 0;
  vi.mocked(createClient).mockResolvedValue({
    from: vi.fn().mockImplementation((table: string) => {
      if (table === "messages") {
        return {
          insert: vi.fn().mockImplementation((row: unknown) => {
            messageInserts.push(row);
            return {
              select: vi.fn().mockReturnValue({
                single: vi.fn().mockResolvedValue({ data: row, error: null }),
              }),
            };
          }),
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                maybeSingle: vi.fn().mockImplementation(() => {
                  messageReads += 1;
                  if (options?.embedError && messageReads === 1) {
                    return Promise.resolve({
                      data: null,
                      error: options.embedError,
                    });
                  }
                  return Promise.resolve({
                    data: {
                      id: MSG_1,
                      organization_id: ORG_A,
                      direction: "outbound",
                      body: BODY,
                      in_reply_to_message_id: INBOUND_ID,
                      ...(options?.embedError
                        ? {}
                        : {
                            channel_message_refs: existingRef
                              ? [
                                  {
                                    channel_identity_id:
                                      existingRef.channel_identity_id ?? IDENTITY_ID,
                                    delivery_status: existingRef.delivery_status,
                                    provider_message_id:
                                      existingRef.provider_message_id,
                                    direction: "outbound",
                                    organization_id:
                                      existingRef.organization_id ?? ORG_A,
                                    channel_identities: {
                                      id:
                                        existingRef.channel_identity_id ??
                                        IDENTITY_ID,
                                      external_address: DEST,
                                      organization_id:
                                        existingRef.identity_organization_id ??
                                        ORG_A,
                                    },
                                  },
                                ]
                              : [],
                          }),
                    },
                    error: null,
                  });
                }),
              }),
            }),
          }),
        };
      }
      if (table === "channel_accounts") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                maybeSingle: vi.fn().mockResolvedValue({
                  data: {
                    id: ACCOUNT_ID,
                    organization_id: ORG_A,
                    channel: "test",
                    status: "active",
                    provider_destination_id: "loopback",
                  },
                  error: null,
                }),
              }),
            }),
          }),
        };
      }
      if (table === "channel_identities") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                maybeSingle: vi.fn().mockResolvedValue({
                  data: {
                    id: IDENTITY_ID,
                    external_address: DEST,
                    organization_id: ORG_A,
                  },
                  error: null,
                }),
              }),
            }),
          }),
        };
      }
      if (table === "channel_message_refs") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                eq: vi.fn().mockReturnValue({
                  maybeSingle: vi.fn().mockResolvedValue({
                    data: existingRef
                      ? {
                          channel_identity_id: IDENTITY_ID,
                          direction: "outbound",
                          organization_id: ORG_A,
                          ...existingRef,
                        }
                      : null,
                    error: null,
                  }),
                }),
              }),
            }),
          }),
          update: vi.fn().mockImplementation((patch: Record<string, unknown>) => {
            refPatches.push(patch);
            writeOrder.push("ref");
            return {
              eq: vi.fn().mockReturnValue({
                eq: vi.fn().mockResolvedValue({
                  error: options?.refUpdateError ?? null,
                }),
              }),
            };
          }),
        };
      }
      if (table === "channel_delivery_jobs") {
        return {
          update: vi.fn().mockImplementation((patch: Record<string, unknown>) => {
            jobPatches.push(patch);
            writeOrder.push("job");
            return {
              eq: vi.fn().mockReturnValue({
                eq: vi.fn().mockResolvedValue({ error: null }),
              }),
            };
          }),
        };
      }
      return {};
    }),
  } as unknown as Awaited<ReturnType<typeof createClient>>);
  return { refPatches, jobPatches, messageInserts, writeOrder };
}

function mockSend(
  send: ChannelDeliveryAdapter["send"]
): ReturnType<typeof vi.fn> {
  const fn = vi.fn(send);
  vi.mocked(getDeliveryAdapter).mockReturnValue({ send: fn });
  return fn;
}

describe("processDueChannelDeliveryJobs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSend(async () => ({
      ok: true,
      providerMessageId: `loopback:${MSG_1}`,
    }));
    vi.mocked(assertOrganizationEntitlement).mockResolvedValue(undefined);
  });

  it("marks adapter delivery sent without invoking AI execution", async () => {
    const { refPatches, jobPatches, writeOrder } = mockDeliveryScope();
    const send = mockSend(async () => ({
      ok: true,
      providerMessageId: `loopback:${MSG_1}`,
    }));
    vi.mocked(claimChannelDeliveryJobs).mockResolvedValue([makeJob()]);

    await processDueChannelDeliveryJobs({ organizationId: ORG_A });

    expect(send).toHaveBeenCalledWith({
      organizationId: ORG_A,
      channelAccountId: ACCOUNT_ID,
      channelIdentityId: IDENTITY_ID,
      messageId: MSG_1,
      destination: DEST,
      body: BODY,
      idempotencyKey: MSG_1,
      traceId: INBOUND_ID,
      verifiedAccount: {
        channel: "test",
        status: "active",
        providerDestinationId: "loopback",
      },
    });
    expect(writeOrder).toEqual(["ref", "job"]);
    expect(processConversationMessage).not.toHaveBeenCalled();
    expect(refPatches[0]).toEqual(
      expect.objectContaining({
        delivery_status: "sent",
        provider_message_id: `loopback:${MSG_1}`,
      })
    );
    expect(jobPatches[0]).toEqual(expect.objectContaining({ status: "completed" }));
  });

  it("isolates delivery failure from AI execution", async () => {
    const { refPatches, jobPatches, writeOrder } = mockDeliveryScope();
    vi.mocked(claimChannelDeliveryJobs).mockResolvedValue([
      makeJob({ attempt_count: 3, max_attempts: 3 }),
    ]);
    mockSend(async () => {
      throw new Error("loopback failed");
    });

    await processDueChannelDeliveryJobs({ organizationId: ORG_A });

    expect(processConversationMessage).not.toHaveBeenCalled();
    expect(jobPatches[0]).toEqual(
      expect.objectContaining({
        status: "failed",
        last_error_code: "CHANNEL_DELIVERY_FAILED",
      })
    );
    expect(refPatches[0]).toEqual(
      expect.objectContaining({
        delivery_status: "failed",
        provider_error_code: "CHANNEL_DELIVERY_FAILED",
      })
    );
    expect(writeOrder).toEqual(["job", "ref"]);
  });

  it("retries a retryable adapter failure then succeeds without recreating the message or invoking AI", async () => {
    const { refPatches, jobPatches, messageInserts, writeOrder } = mockDeliveryScope();
    const send = mockSend(async () => ({
      ok: false,
      errorCode: "CHANNEL_DELIVERY_FAILED",
      retryable: true,
    }));
    vi.mocked(claimChannelDeliveryJobs).mockResolvedValueOnce([
      makeJob({ attempt_count: 1, max_attempts: 3 }),
    ]);

    await processDueChannelDeliveryJobs({ organizationId: ORG_A });

    expect(jobPatches[0]).toEqual(
      expect.objectContaining({
        status: "pending",
        last_error_code: "CHANNEL_DELIVERY_FAILED",
        completed_at: null,
      })
    );
    expect(refPatches[0]).toEqual(
      expect.objectContaining({
        delivery_status: "queued",
        provider_error_code: "CHANNEL_DELIVERY_FAILED",
      })
    );
    expect(writeOrder).toEqual(["job", "ref"]);
    expect(messageInserts).toHaveLength(0);
    expect(processConversationMessage).not.toHaveBeenCalled();
    expect(executeFromRecommendation).not.toHaveBeenCalled();
    expect(escalateToHuman).not.toHaveBeenCalled();
    expect(pauseAI).not.toHaveBeenCalled();
    expect(resumeAI).not.toHaveBeenCalled();

    send.mockResolvedValueOnce({
      ok: true,
      providerMessageId: `loopback:${MSG_1}`,
    });
    vi.mocked(claimChannelDeliveryJobs).mockResolvedValueOnce([
      makeJob({ attempt_count: 2, max_attempts: 3 }),
    ]);

    await processDueChannelDeliveryJobs({ organizationId: ORG_A });

    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenNthCalledWith(1, expect.objectContaining({
      messageId: MSG_1,
      idempotencyKey: MSG_1,
    }));
    expect(send).toHaveBeenNthCalledWith(2, expect.objectContaining({
      messageId: MSG_1,
      idempotencyKey: MSG_1,
    }));
    expect(jobPatches[1]).toEqual(expect.objectContaining({ status: "completed" }));
    expect(writeOrder).toEqual(["job", "ref", "ref", "job"]);
    expect(refPatches[1]).toEqual(
      expect.objectContaining({
        delivery_status: "sent",
        provider_message_id: `loopback:${MSG_1}`,
      })
    );
    expect(messageInserts).toHaveLength(0);
    expect(processConversationMessage).not.toHaveBeenCalled();
  });

  it("fails terminal adapter errors without retrying", async () => {
    const { refPatches, jobPatches, writeOrder } = mockDeliveryScope();
    mockSend(async () => ({
      ok: false,
      errorCode: "INVALID_DESTINATION",
      retryable: false,
    }));
    vi.mocked(claimChannelDeliveryJobs).mockResolvedValue([
      makeJob({ attempt_count: 1, max_attempts: 3 }),
    ]);

    await processDueChannelDeliveryJobs({ organizationId: ORG_A });

    expect(jobPatches[0]).toEqual(
      expect.objectContaining({
        status: "failed",
        last_error_code: "INVALID_DESTINATION",
      })
    );
    expect(refPatches[0]).toEqual(
      expect.objectContaining({
        delivery_status: "failed",
        provider_error_code: "INVALID_DESTINATION",
      })
    );
    expect(writeOrder).toEqual(["job", "ref"]);
    expect(processConversationMessage).not.toHaveBeenCalled();
  });

  it("completes a reclaimed job without sending again when the provider already accepted it", async () => {
    const { refPatches, jobPatches, messageInserts, writeOrder } = mockDeliveryScope({
      delivery_status: "sent",
      provider_message_id: `loopback:${MSG_1}`,
      channel_identity_id: IDENTITY_ID,
    });
    const send = mockSend(async () => ({
      ok: true,
      providerMessageId: `loopback:${MSG_1}`,
    }));
    vi.mocked(claimChannelDeliveryJobs).mockResolvedValue([
      makeJob({ attempt_count: 2, max_attempts: 3 }),
    ]);

    await processDueChannelDeliveryJobs({ organizationId: ORG_A });

    expect(send).not.toHaveBeenCalled();
    expect(refPatches).toHaveLength(0);
    expect(writeOrder).toEqual(["job"]);
    expect(jobPatches[0]).toEqual(expect.objectContaining({ status: "completed" }));
    expect(messageInserts).toHaveLength(0);
    expect(processConversationMessage).not.toHaveBeenCalled();
    expect(executeFromRecommendation).not.toHaveBeenCalled();
    expect(escalateToHuman).not.toHaveBeenCalled();
    expect(pauseAI).not.toHaveBeenCalled();
    expect(resumeAI).not.toHaveBeenCalled();
  });

  it("fails unsupported channels without falling back to the test adapter", async () => {
    const { jobPatches } = mockDeliveryScope();
    vi.mocked(getDeliveryAdapter).mockImplementation(() => {
      throw new UnsupportedChannelError("unknown");
    });
    vi.mocked(claimChannelDeliveryJobs).mockResolvedValue([makeJob()]);

    await processDueChannelDeliveryJobs({ organizationId: ORG_A });

    expect(jobPatches[0]).toEqual(
      expect.objectContaining({
        status: "failed",
        last_error_code: "CHANNEL_UNSUPPORTED",
      })
    );
    expect(processConversationMessage).not.toHaveBeenCalled();
  });

  it("rejects an identity that belongs to another organization", async () => {
    const { jobPatches, writeOrder } = mockDeliveryScope({
      delivery_status: "queued",
      provider_message_id: null,
      identity_organization_id: "bbbbbbbb-0000-0000-0000-000000000002",
    });
    const send = mockSend(async () => ({
      ok: true,
      providerMessageId: `loopback:${MSG_1}`,
    }));
    vi.mocked(claimChannelDeliveryJobs).mockResolvedValue([makeJob()]);

    await processDueChannelDeliveryJobs({ organizationId: ORG_A });

    expect(send).not.toHaveBeenCalled();
    expect(jobPatches[0]).toEqual(
      expect.objectContaining({
        status: "failed",
        last_error_code: "TENANT_ACCESS_DENIED",
      })
    );
    expect(writeOrder).toEqual(["job", "ref"]);
    expect(processConversationMessage).not.toHaveBeenCalled();
  });

  it("logs a message-ref persistence failure without sending a second time", async () => {
    const send = mockSend(async () => ({
      ok: true,
      providerMessageId: `loopback:${MSG_1}`,
    }));
    const { writeOrder } = mockDeliveryScope(undefined, {
      refUpdateError: { code: "57014" },
    });
    vi.mocked(claimChannelDeliveryJobs).mockResolvedValue([makeJob()]);

    await processDueChannelDeliveryJobs({ organizationId: ORG_A });

    expect(send).toHaveBeenCalledTimes(1);
    expect(writeOrder).toEqual(["ref", "job"]);
    expect(logger.error).toHaveBeenCalledWith(
      "Failed to update channel message ref",
      expect.objectContaining({ organizationId: ORG_A, code: "57014" })
    );
  });

  it("falls back to separate scope reads when the message embed is unavailable", async () => {
    const send = mockSend(async () => ({
      ok: true,
      providerMessageId: `loopback:${MSG_1}`,
    }));
    mockDeliveryScope(undefined, {
      embedError: {
        code: "PGRST200",
        message:
          "Could not find a relationship between messages and channel_message_refs",
      },
    });
    vi.mocked(claimChannelDeliveryJobs).mockResolvedValue([makeJob()]);

    await processDueChannelDeliveryJobs({ organizationId: ORG_A });

    expect(send).toHaveBeenCalledTimes(1);
    expect(logger.info).toHaveBeenCalledWith(
      "FORENSIC_DELIVERY_SCOPE_EMBED_FALLBACK",
      expect.objectContaining({
        organizationId: ORG_A,
        messageId: MSG_1,
        code: "PGRST200",
      })
    );
    const drain = vi.mocked(logger.info).mock.calls.find(
      (call) => call[0] === "FORENSIC_DELIVERY_DRAIN"
    );
    expect(drain?.[1]).toEqual(
      expect.objectContaining({
        scopeRefFoldedIntoMessageQuery: false,
        scopeIdentityFoldedIntoMessageQuery: false,
      })
    );
  });

  it("attaches delivery stages to the inbound message trace", async () => {
    mockDeliveryScope();
    vi.mocked(claimChannelDeliveryJobs).mockResolvedValue([makeJob()]);
    startLatencyTrace({
      inboundMessageId: INBOUND_ID,
      organizationId: ORG_A,
      conversationId: "cccccccc-0000-4000-8000-000000000001",
      channel: "test",
    });

    await processDueChannelDeliveryJobs({ organizationId: ORG_A });
    finalizeLatencyTrace(INBOUND_ID);

    const complete = vi.mocked(logger.info).mock.calls.find(
      (call) => call[0] === "LATENCY_TRACE_COMPLETE"
    );
    const stages = (
      complete?.[1] as { stages?: { name: string }[] } | undefined
    )?.stages?.map((stage) => stage.name);
    expect(stages).toEqual(
      expect.arrayContaining([
        "delivery_scope_loaded",
        "outbound_api_start",
        "outbound_api_done",
      ])
    );
    const drain = vi.mocked(logger.info).mock.calls.find(
      (call) => call[0] === "FORENSIC_DELIVERY_DRAIN"
    );
    expect(drain?.[1]).toEqual(
      expect.objectContaining({
        traceId: INBOUND_ID,
        outboundMessageId: MSG_1,
        excludesClaimMs: true,
        outcomeParallel: false,
        scopeIdentityFoldedIntoMessageQuery: true,
      })
    );
  });

  it("claims a batch of due jobs on admin drain without shrinking the limit", async () => {
    mockDeliveryScope();
    vi.mocked(claimChannelDeliveryJobs).mockResolvedValue([]);
    await processDueChannelDeliveryJobs({ useAdminClient: true });
    expect(claimChannelDeliveryJobs).toHaveBeenCalledWith({
      limit: 5,
      organizationId: null,
    });
  });

  it("does not deliver a suspended organization's queued job", async () => {
    const { jobPatches } = mockDeliveryScope();
    const send = mockSend(async () => ({
      ok: true,
      providerMessageId: `loopback:${MSG_1}`,
    }));
    vi.mocked(assertOrganizationEntitlement).mockRejectedValue(new TenantAccessError());
    vi.mocked(claimChannelDeliveryJobs).mockResolvedValue([makeJob()]);

    await processDueChannelDeliveryJobs({ organizationId: ORG_A });

    expect(send).not.toHaveBeenCalled();
    expect(jobPatches[0]).toEqual(
      expect.objectContaining({
        status: "failed",
        last_error_code: "TENANT_ACCESS_DENIED",
      })
    );
  });

  it("retries a delivery job when the entitlement lookup fails", async () => {
    const { jobPatches } = mockDeliveryScope();
    const send = mockSend(async () => ({
      ok: true,
      providerMessageId: `loopback:${MSG_1}`,
    }));
    vi.mocked(assertOrganizationEntitlement).mockRejectedValue(new OperationalError());
    vi.mocked(claimChannelDeliveryJobs).mockResolvedValue([
      makeJob({ attempt_count: 1, max_attempts: 3 }),
    ]);

    await processDueChannelDeliveryJobs({ organizationId: ORG_A });

    expect(send).not.toHaveBeenCalled();
    expect(jobPatches[0]).toEqual(
      expect.objectContaining({
        status: "pending",
        last_error_code: "OPERATIONAL_ERROR",
      })
    );
  });
});
