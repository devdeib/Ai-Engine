/**
 * Invite, recovery, and signup confirmation link handling.
 * The email link lands on /auth/confirm with token_hash and type.
 * Verification uses the SSR client so the session is stored in cookies.
 * The token hash is never written to logs or to the next URL.
 *
 * Signup users already chose a password, so they continue to /dashboard.
 * Invite and recovery users must set a password first.
 */

export const CONFIRM_OTP_TYPES = [
  "invite",
  "recovery",
  "signup",
  "email",
] as const;

export type ConfirmOtpType = (typeof CONFIRM_OTP_TYPES)[number];

export type ConfirmFailureReason =
  | "missing"
  | "unsupported"
  | "invalid"
  | "expired";

const TOKEN_HASH_MAX_LENGTH = 512;

const SET_PASSWORD_TYPES = new Set<ConfirmOtpType>(["invite", "recovery"]);

export function parseConfirmQuery(params: URLSearchParams):
  | { ok: true; tokenHash: string; type: ConfirmOtpType }
  | { ok: false; reason: "missing" | "unsupported" } {
  const tokenHash = params.get("token_hash")?.trim() ?? "";
  const type = params.get("type")?.trim() ?? "";

  if (!tokenHash) {
    return { ok: false, reason: "missing" };
  }
  if (tokenHash.length > TOKEN_HASH_MAX_LENGTH) {
    return { ok: false, reason: "unsupported" };
  }
  if (!CONFIRM_OTP_TYPES.includes(type as ConfirmOtpType)) {
    return { ok: false, reason: "unsupported" };
  }

  return { ok: true, tokenHash, type: type as ConfirmOtpType };
}

export function confirmFailureReason(message: string): "expired" | "invalid" {
  return /expired|already\s+(been\s+)?used|already\s+verified/i.test(message)
    ? "expired"
    : "invalid";
}

export function confirmErrorPath(reason: ConfirmFailureReason): string {
  return `/auth/confirm/error?reason=${reason}`;
}

/**
 * Post-verify destination. Invite/recovery need a password; signup/email
 * already have one from registration (or are magic-link style sessions).
 */
export function confirmSuccessPath(type: ConfirmOtpType): string {
  if (SET_PASSWORD_TYPES.has(type)) {
    return "/auth/set-password";
  }
  return "/dashboard";
}

type VerifyOtpClient = {
  auth: {
    verifyOtp: (args: {
      token_hash: string;
      type: ConfirmOtpType;
    }) => Promise<{ error: { message: string } | null }>;
  };
};

export async function confirmAuthLink(
  supabase: VerifyOtpClient,
  input: { tokenHash: string; type: ConfirmOtpType }
): Promise<{ ok: true } | { ok: false; reason: "expired" | "invalid" }> {
  const { error } = await supabase.auth.verifyOtp({
    token_hash: input.tokenHash,
    type: input.type,
  });
  if (error) {
    return { ok: false, reason: confirmFailureReason(error.message) };
  }
  return { ok: true };
}
