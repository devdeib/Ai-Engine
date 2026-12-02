/**
 * Application-level signup confirmation resend rate limiting.
 * Uses a hashed email identifier and an atomic Postgres claim RPC.
 */
import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/db/types";
import { normalizePendingConfirmationEmail } from "@/modules/auth/pending-confirmation-cookie";

export const RESEND_COOLDOWN_SECONDS = 60;
export const RESEND_MAX_ATTEMPTS_15M = 3;
export const RESEND_MAX_ATTEMPTS_60M = 5;

export type ResendRateLimitReason =
  | "ok"
  | "cooldown"
  | "window_15m"
  | "window_60m"
  | "invalid_hash"
  | "error";

export interface ResendRateLimitDecision {
  allowed: boolean;
  reason: ResendRateLimitReason;
  retryAfterSeconds: number;
  message: string;
}

export function hashSignupEmailForRateLimit(email: string): string {
  const normalized = normalizePendingConfirmationEmail(email);
  return createHash("sha256")
    .update("zeus-signup-resend-v1:")
    .update(normalized)
    .digest("hex");
}

export function formatResendRateLimitMessage(
  reason: ResendRateLimitReason,
  retryAfterSeconds: number
): string {
  const wait = Math.max(1, Math.ceil(retryAfterSeconds));
  if (reason === "cooldown") {
    return `Please wait ${wait} second${wait === 1 ? "" : "s"} before requesting another confirmation email.`;
  }
  if (reason === "window_15m") {
    return `You have reached the limit of ${RESEND_MAX_ATTEMPTS_15M} confirmation emails in 15 minutes. Please wait ${wait} second${wait === 1 ? "" : "s"} and try again.`;
  }
  if (reason === "window_60m") {
    return `You have reached the limit of ${RESEND_MAX_ATTEMPTS_60M} confirmation emails in 60 minutes. Please wait ${wait} second${wait === 1 ? "" : "s"} and try again.`;
  }
  return "Please wait a moment before requesting another confirmation email.";
}

function asReason(value: unknown): ResendRateLimitReason {
  if (
    value === "ok" ||
    value === "cooldown" ||
    value === "window_15m" ||
    value === "window_60m" ||
    value === "invalid_hash"
  ) {
    return value;
  }
  return "error";
}

export async function claimSignupResendAttempt(
  supabase: SupabaseClient<Database>,
  email: string
): Promise<ResendRateLimitDecision> {
  const emailHash = hashSignupEmailForRateLimit(email);
  // Cast keeps the call typed against Database while avoiding Supabase's
  // overloaded rpc() inference treating Args as undefined for jsonb RPCs.
  const { data, error } = await supabase.rpc(
    "claim_signup_resend_attempt" as never,
    { p_email_hash: emailHash } as never
  );

  if (error || data == null) {
    return {
      allowed: false,
      reason: "error",
      retryAfterSeconds: RESEND_COOLDOWN_SECONDS,
      message: formatResendRateLimitMessage("error", RESEND_COOLDOWN_SECONDS),
    };
  }

  const payload =
    typeof data === "string"
      ? (JSON.parse(data) as Record<string, unknown>)
      : (data as Record<string, unknown>);

  const reason = asReason(payload.reason);
  const allowed = payload.allowed === true && reason === "ok";
  const retryAfterSeconds =
    typeof payload.retry_after_seconds === "number" &&
    Number.isFinite(payload.retry_after_seconds)
      ? Math.max(0, Math.ceil(payload.retry_after_seconds))
      : RESEND_COOLDOWN_SECONDS;

  return {
    allowed,
    reason,
    retryAfterSeconds,
    message: allowed
      ? ""
      : formatResendRateLimitMessage(reason, retryAfterSeconds),
  };
}
