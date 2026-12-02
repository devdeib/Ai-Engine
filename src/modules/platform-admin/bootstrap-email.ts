import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Normalize an email for the platform-admin bootstrap allowlist comparison.
 * Blank input stays blank so the caller can fail closed.
 */
export function normalizeBootstrapEmail(value: string): string {
  return value.trim().toLowerCase();
}

/**
 * Compare two emails without short-circuiting on the raw string length.
 * Both sides are hashed before the fixed-length comparison.
 */
export function bootstrapEmailsMatch(
  sessionEmail: string,
  allowlistedEmail: string
): boolean {
  const left = createHash("sha256")
    .update(normalizeBootstrapEmail(sessionEmail))
    .digest();
  const right = createHash("sha256")
    .update(normalizeBootstrapEmail(allowlistedEmail))
    .digest();
  return timingSafeEqual(left, right);
}
