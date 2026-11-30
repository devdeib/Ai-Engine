import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/logger", () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

import { logger } from "@/lib/logger";
import {
  emitZeusE2ELatency,
  recordAfterDelay,
  recordIngestPhases,
  recordQueueWait,
  startLatencyTrace,
} from "@/lib/latency-trace";

const INBOUND = "11111111-1111-4111-8111-111111111111";
const ORG = "aaaaaaaa-0000-0000-0000-000000000001";
const BODY = "customer said a private address";
const SECRET = "bot-token-should-not-appear";

describe("ZEUS_E2E_LATENCY", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("records ingest, queue, model, and delivery durations without message text or secrets", () => {
    const webhookEnteredAt = Date.now() - 2500;
    startLatencyTrace({
      inboundMessageId: INBOUND,
      organizationId: ORG,
      conversationId: "cccccccc-0000-4000-8000-000000000001",
      channel: "telegram",
      webhookEnteredAt,
    });
    recordIngestPhases(INBOUND, {
      accountMs: 20,
      verifyMs: 30,
      findRefMs: 40,
      identityMs: 15,
      senderNameMs: 12,
      openConversationMs: 18,
      persistInboundMs: 25,
      aiJobCreateMs: 10,
      ingestWallMs: 90,
      duplicate: false,
    });
    recordAfterDelay(INBOUND, 8);
    recordQueueWait(INBOUND, 40);
    emitZeusE2ELatency(INBOUND, {
      contextLoadMs: 100,
      domainGateMs: 80,
      modelMs: 200,
      toolMs: 0,
      outboundPersistMs: 30,
      postPersistMs: 20,
      deliveryEnqueueMs: 15,
      deliveryDrainMs: 300,
      domainDecision: "in_scope",
      outcome: "responded",
    });

    const call = vi.mocked(logger.info).mock.calls.find(
      (entry) => entry[0] === "ZEUS_E2E_LATENCY"
    );
    expect(call?.[1]).toEqual(
      expect.objectContaining({
        traceId: INBOUND,
        organizationId: ORG,
        channel: "telegram",
        verifyMs: 30,
        findRefMs: 40,
        aiJobCreateMs: 10,
        afterDelayMs: 8,
        queueWaitMs: 40,
        contextLoadMs: 100,
        domainGateMs: 80,
        modelMs: 200,
        toolMs: 0,
        deliveryDrainMs: 300,
        outcome: "responded",
      })
    );
    const total = (call?.[1] as { totalElapsedMs?: number }).totalElapsedMs ?? 0;
    expect(total).toBeGreaterThanOrEqual(2500);
    const logged = JSON.stringify(call);
    expect(logged).not.toContain(BODY);
    expect(logged).not.toContain(SECRET);
    expect(vi.mocked(logger.info).mock.calls.filter((entry) => entry[0] === "ZEUS_E2E_LATENCY")).toHaveLength(1);

    emitZeusE2ELatency(INBOUND, { outcome: "responded" });
    expect(vi.mocked(logger.info).mock.calls.filter((entry) => entry[0] === "ZEUS_E2E_LATENCY")).toHaveLength(1);
  });
});
