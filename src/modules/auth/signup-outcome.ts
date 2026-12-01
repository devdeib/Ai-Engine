/**
 * Interprets Supabase signUp() results for Soft Launch registration.
 *
 * When email confirmations are enabled, Auth returns a user without a session.
 * When they are disabled, Auth returns a session immediately.
 * Duplicate confirmed emails may return a fake empty identities array and no
 * session (Auth anti-enumeration) — treat that like confirmation-pending so
 * we do not reveal whether the address exists.
 */

export type SignUpAuthData = {
  user: {
    id: string;
    identities?: Array<unknown> | null;
  } | null;
  session: { access_token?: string } | null;
};

export type SignUpOutcome =
  | { kind: "authenticated" }
  | { kind: "confirmation_required" };

export function resolveSignUpOutcome(data: SignUpAuthData): SignUpOutcome {
  if (data.session) {
    return { kind: "authenticated" };
  }
  return { kind: "confirmation_required" };
}

export function isSignUpAlreadyRegisteredMessage(message: string): boolean {
  const normalized = message.toLowerCase();
  return (
    normalized.includes("already registered") ||
    normalized.includes("already been registered") ||
    normalized.includes("user already exists")
  );
}
