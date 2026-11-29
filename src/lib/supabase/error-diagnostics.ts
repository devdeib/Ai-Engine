/**
 * Safe fields from a Supabase/PostgREST error.
 * Never includes details, hints, URLs, headers, or credential-shaped text.
 */

const SAFE_MESSAGE_LIMIT = 180;

/**
 * Any match rejects the whole message. Patterns are conservative:
 * a schema-qualified name such as public.channel_account_secrets is kept,
 * while URLs, addresses, and credential shapes are not.
 */
const UNSAFE_MESSAGE_PATTERNS: readonly RegExp[] = [
  /eyJ[A-Za-z0-9_-]{8,}/,
  /sb_(?:secret|publishable)_/i,
  /bearer\s+\S+/i,
  /whsec_/i,
  /\/bot[A-Za-z0-9:_-]{8,}/i,
  /\d{6,}:[A-Za-z0-9_-]{20,}/,
  /\b[0-9a-f]{64}\b/i,
  /\bsk-[A-Za-z0-9]{16,}\b/,
  /https?:\/\//i,
  /\bwww\./i,
  /\blocalhost\b/i,
  /\b[a-z0-9-]+(?:\.[a-z0-9-]+)+[/?#]/i,
  /\b(?:[a-z0-9-]+\.)+(?:com|org|net|io|app|dev|co|uk|sa|ae|ai|gov|edu)\b/i,
  /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i,
  /\b(?:\d{1,3}\.){3}\d{1,3}\b/,
  /\+\d{8,}/,
  /\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b/,
  /\(\d{3}\)\s*\d{3}[-.\s]?\d{4}/,
  /\b\d{10,}\b/,
];

export interface SupabaseErrorDiagnostics {
  code: string | null;
  codeMissing: boolean;
  httpStatus: number | null;
  safeMessage: string | null;
}

export function supabaseErrorDiagnostics(
  error: Record<string, unknown> | null | undefined,
  httpStatus?: unknown
): SupabaseErrorDiagnostics {
  const rawCode = typeof error?.code === "string" ? error.code.trim() : "";
  const code = rawCode.length > 0 ? rawCode : null;

  return {
    code,
    codeMissing: code === null,
    httpStatus:
      typeof httpStatus === "number" && Number.isFinite(httpStatus)
        ? httpStatus
        : null,
    safeMessage: redactMessage(error?.message),
  };
}

function redactMessage(message: unknown): string | null {
  if (typeof message !== "string") {
    return null;
  }
  const trimmed = message.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (UNSAFE_MESSAGE_PATTERNS.some((pattern) => pattern.test(trimmed))) {
    return null;
  }
  return trimmed.slice(0, SAFE_MESSAGE_LIMIT);
}
