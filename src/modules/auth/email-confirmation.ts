/**
 * Helpers for requiring a verified email before tenant dashboard access.
 */

export type AuthUserEmailState = {
  id: string;
  email_confirmed_at?: string | null;
} | null;

/**
 * Supabase sets email_confirmed_at when confirmations are off (auto-confirm)
 * or after the user completes invite/signup/recovery verification.
 * A missing confirmation timestamp means the account must not enter /dashboard.
 */
export function isEmailConfirmed(user: AuthUserEmailState): boolean {
  if (!user) {
    return false;
  }
  const confirmedAt = user.email_confirmed_at;
  return typeof confirmedAt === "string" && confirmedAt.trim().length > 0;
}

export function isEmailNotConfirmedAuthError(message: string): boolean {
  return /email\s+not\s+confirmed|confirm(ation)?\s+(your\s+)?email/i.test(
    message
  );
}
