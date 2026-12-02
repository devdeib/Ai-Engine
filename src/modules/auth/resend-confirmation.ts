/**
 * Signup confirmation email resend helpers.
 * Never reveal whether an address is registered.
 */
import { z } from "zod";

export const GENERIC_RESEND_SUCCESS_MESSAGE =
  "If that address needs verification, a new confirmation email is on the way. Check your inbox and spam folder.";

export const GENERIC_RESEND_RATE_LIMIT_MESSAGE =
  "Please wait a moment before requesting another confirmation email.";

export const GENERIC_RESEND_ERROR_MESSAGE =
  "Unable to send a confirmation email right now. Please try again shortly.";

export const resendConfirmationSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, "Email is required")
    .email("Invalid email address")
    .transform((value) => value.toLowerCase()),
});

export type ResendConfirmationInput = z.infer<typeof resendConfirmationSchema>;

export function isResendRateLimitError(message: string): boolean {
  return /rate.?limit|too many requests|over_email_send_rate_limit|email rate limit|only request this after|security purposes.*only request/i.test(
    message
  );
}

/**
 * Map Supabase resend failures to a safe user-facing outcome.
 * Unknown errors are treated as generic success so callers cannot probe
 * whether an address exists.
 */
export function resolveResendConfirmationOutcome(
  errorMessage: string | null | undefined
): { kind: "success" | "rate_limited"; message: string } {
  if (!errorMessage) {
    return { kind: "success", message: GENERIC_RESEND_SUCCESS_MESSAGE };
  }

  if (isResendRateLimitError(errorMessage)) {
    return { kind: "rate_limited", message: GENERIC_RESEND_RATE_LIMIT_MESSAGE };
  }

  return { kind: "success", message: GENERIC_RESEND_SUCCESS_MESSAGE };
}
