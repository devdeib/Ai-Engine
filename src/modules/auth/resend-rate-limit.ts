/**
 * Application-level signup confirmation resend rate limiting.
 *
 * Attempt accounting:
 * - claimSignupResendAttempt reserves a slot atomically BEFORE Auth resend.
 * - Completed Auth responses (including anti-enumeration / provider rate limits)
 *   keep the consumed attempt so concurrent callers cannot bypass limits.
 * - Unexpected transport/runtime failures after a successful claim call
 *   releaseSignupResendAttempt to pop the latest timestamp.
 *
 * RPCs are service_role-only; this module uses the admin client narrowly for
 * claim/release and never for Auth.resend.
 */
import "server-only";
import { createHash } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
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
  | "global_limit"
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
  if (reason === "global_limit") {
    return `Please wait ${wait} second${wait === 1 ? "" : "s"} before requesting another confirmation email.`;
  }
  return "Please wait a moment before requesting another confirmation email.";
}

function asReason(value: unknown): ResendRateLimitReason {
  if (
    value === "ok" ||
    value === "cooldown" ||
    value === "window_15m" ||
    value === "window_60m" ||
    value === "invalid_hash" ||
    value === "global_limit"
  ) {
    return value;
  }
  return "error";
}

function parseRpcPayload(data: unknown): Record<string, unknown> | null {
  if (data == null) return null;
  if (typeof data === "string") {
    try {
      return JSON.parse(data) as Record<string, unknown>;
    } catch {
      return null;
    }
  }
  if (typeof data === "object") {
    return data as Record<string, unknown>;
  }
  return null;
}

export async function claimSignupResendAttempt(
  email: string
): Promise<ResendRateLimitDecision> {
  const emailHash = hashSignupEmailForRateLimit(email);
  const admin = createAdminClient();
  const { data, error } = await admin.rpc(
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

  const payload = parseRpcPayload(data);
  if (!payload) {
    return {
      allowed: false,
      reason: "error",
      retryAfterSeconds: RESEND_COOLDOWN_SECONDS,
      message: formatResendRateLimitMessage("error", RESEND_COOLDOWN_SECONDS),
    };
  }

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

/**
 * Release the latest reserved attempt after an unexpected failure that occurs
 * before Auth returns a completed response. Safe to call best-effort.
 */
export async function releaseSignupResendAttempt(email: string): Promise<void> {
  const emailHash = hashSignupEmailForRateLimit(email);
  const admin = createAdminClient();
  await admin.rpc("release_signup_resend_attempt" as never, {
    p_email_hash: emailHash,
  } as never);
}
