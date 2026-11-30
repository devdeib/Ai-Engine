import "server-only";
import { after } from "next/server";
import { isAppError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { recordAfterDelay } from "@/lib/latency-trace";

/**
 * Runs work after the HTTP response is sent. If there is no request
 * context (unit tests), the job remains pending for a later drain.
 */
export function scheduleAiJobProcessing(
  task: () => Promise<void>,
  meta?: { traceId?: string }
): void {
  const scheduledAt = Date.now();
  try {
    after(async () => {
      const afterStartedAt = Date.now();
      const afterDelayMs = afterStartedAt - scheduledAt;
      if (meta?.traceId) {
        recordAfterDelay(meta.traceId, afterDelayMs);
      }
      logger.info("AFTER_CALLBACK_DELAY", {
        afterDelayMs,
        ...(meta?.traceId ? { traceId: meta.traceId } : {}),
      });
      try {
        await task();
      } catch (error: unknown) {
        logger.error("AI job processing failed", {
          code: isAppError(error) ? error.code : "INTERNAL_ERROR",
        });
      }
    });
  } catch {
    logger.warn("AI job processing was not scheduled");
  }
}