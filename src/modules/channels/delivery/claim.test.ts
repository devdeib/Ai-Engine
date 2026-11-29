/**
 * Delivery claim RPC wrapper. Atomic claiming lives in SQL.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(),
}));

vi.mock("@/lib/logger", () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

import { createClient } from "@/lib/supabase/server";
import { logger } from "@/lib/logger";
import { claimChannelDeliveryJobs } from "@/modules/channels/delivery/claim";

const ORG_A = "aaaaaaaa-0000-0000-0000-000000000001";

describe("claimChannelDeliveryJobs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns an empty list and preserves a PostgreSQL code", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: null,
      error: {
        code: "42501",
        message: "permission denied for function claim_channel_delivery_jobs",
        details: "secret-detail",
        hint: "secret-hint",
      },
      status: 403,
    });
    vi.mocked(createClient).mockResolvedValue({
      rpc,
    } as unknown as Awaited<ReturnType<typeof createClient>>);

    await expect(
      claimChannelDeliveryJobs({ limit: 2, organizationId: ORG_A })
    ).resolves.toEqual([]);
    expect(logger.error).toHaveBeenCalledWith("Failed to claim channel delivery jobs", {
      organizationId: ORG_A,
      operation: "channel_delivery_claim",
      code: "42501",
      codeMissing: false,
      httpStatus: 403,
      safeMessage: "permission denied for function claim_channel_delivery_jobs",
    });
    const logged = JSON.stringify(vi.mocked(logger.error).mock.calls);
    expect(logged).not.toContain("secret-detail");
    expect(logged).not.toContain("secret-hint");
    expect(logged).not.toContain("INTERNAL_ERROR");
  });

  it("logs a missing or empty code as null and redacts credential text", async () => {
    const token = "123456:AA" + "z".repeat(30);
    const rpc = vi.fn()
      .mockResolvedValueOnce({
        data: null,
        error: { message: "Invalid API key", details: "raw-detail", hint: "raw-hint" },
        status: 401,
      })
      .mockResolvedValueOnce({
        data: null,
        error: { code: "", message: `failed ${token}`, details: "raw-detail" },
        status: 500,
      });
    vi.mocked(createClient).mockResolvedValue({
      rpc,
    } as unknown as Awaited<ReturnType<typeof createClient>>);

    await expect(claimChannelDeliveryJobs({ limit: 1 })).resolves.toEqual([]);
    expect(logger.error).toHaveBeenLastCalledWith("Failed to claim channel delivery jobs", {
      organizationId: undefined,
      operation: "channel_delivery_claim",
      code: null,
      codeMissing: true,
      httpStatus: 401,
      safeMessage: "Invalid API key",
    });

    await expect(
      claimChannelDeliveryJobs({ limit: 1, organizationId: ORG_A })
    ).resolves.toEqual([]);
    expect(logger.error).toHaveBeenLastCalledWith("Failed to claim channel delivery jobs", {
      organizationId: ORG_A,
      operation: "channel_delivery_claim",
      code: null,
      codeMissing: true,
      httpStatus: 500,
      safeMessage: null,
    });
    const logged = JSON.stringify(vi.mocked(logger.error).mock.calls);
    expect(logged).not.toContain(token);
    expect(logged).not.toContain("raw-detail");
    expect(logged).not.toContain("raw-hint");
    expect(logged).not.toContain("INTERNAL_ERROR");
  });
});
