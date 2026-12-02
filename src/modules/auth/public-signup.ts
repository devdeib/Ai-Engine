/**
 * Public self-serve registration gates.
 *
 * Both must be open for company signup:
 * 1. ALLOW_PUBLIC_SIGNUP=true (deployment / env kill switch)
 * 2. organization_entitlement_pilot_quota.public_signup_enabled (DB switch)
 *
 * Existing login and invite confirmation are unaffected — only the public
 * signUpAction / sign-up UI consult these helpers before Auth.signUp.
 */
import type { Database } from "@/lib/db/types";
import { createAdminClient } from "@/lib/supabase/admin";
import { logger } from "@/lib/logger";

type PublicSignupSwitchRow = Pick<
  Database["public"]["Tables"]["organization_entitlement_pilot_quota"]["Row"],
  "public_signup_enabled"
>;

export function isPublicSignupEnvEnabled(): boolean {
  return process.env.ALLOW_PUBLIC_SIGNUP?.trim().toLowerCase() === "true";
}

/**
 * @deprecated Prefer isPublicSignupEnvEnabled or isPublicSignupAllowed.
 * Kept as the env-only alias used by older call sites during the free phase.
 */
export function isPublicSignupEnabled(): boolean {
  return isPublicSignupEnvEnabled();
}

/**
 * Server-side read of the registration singleton.
 * Fail-closed: any read error means public signup is treated as disabled.
 * Uses the service-role client (table is not readable by anon/authenticated).
 */
export async function isDatabasePublicSignupEnabled(): Promise<boolean> {
  try {
    const admin = createAdminClient();
    // Hand-written Database typings omit generated Relationship metadata, so
    // narrow the singleton payload explicitly after the service-role read.
    const { data, error } = await admin
      .from("organization_entitlement_pilot_quota")
      .select("public_signup_enabled")
      .eq("id", 1)
      .maybeSingle();

    if (error) {
      logger.error("Failed to read public signup switch", {
        error: error.message,
      });
      return false;
    }

    const row = data as PublicSignupSwitchRow | null;
    if (!row) {
      logger.error("Public signup switch singleton row missing");
      return false;
    }

    return row.public_signup_enabled === true;
  } catch (err) {
    logger.error("Failed to read public signup switch", {
      error: err instanceof Error ? err.message : "unknown",
    });
    return false;
  }
}

/**
 * Combined gate for public company registration.
 * Call only from server actions / server components before Auth.signUp.
 */
export async function isPublicSignupAllowed(): Promise<boolean> {
  if (!isPublicSignupEnvEnabled()) {
    return false;
  }
  return isDatabasePublicSignupEnabled();
}
