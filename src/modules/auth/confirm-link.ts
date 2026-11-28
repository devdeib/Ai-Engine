/**
 * Invite and recovery link handling.
 * The email link lands on /auth/confirm with token_hash and type.
 * Verification uses the SSR client so the session is stored in cookies.
 * The token hash is never written to logs or to the next URL.
 */

export const CONFIRM_OTP_TYPES = ["invite", "recovery"] as const;

export type ConfirmOtpType = (typeof CONFIRM_OTP_TYPES)[number];

export type ConfirmFailureReason =
  | "missing"
  | "unsupported"
  | "invalid"
  | "expired";

const TOKEN_HASH_MAX_LENGTH = 512;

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
  return /expired/i.test(message) ? "expired" : "invalid";
}

export function confirmErrorPath(reason: ConfirmFailureReason): string {
  return `/auth/confirm/error?reason=${reason}`;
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
