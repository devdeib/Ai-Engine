/**
 * Server-side platform-admin authorization.
 *
 * The session user id from getUser() is the only identity that is checked.
 * Organization membership and organization role are not platform privileges.
 */
import "server-only";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { AuthenticationError, AuthorizationError } from "@/lib/errors";
import { logger } from "@/lib/logger";

export interface PlatformAdminIdentity {
  userId: string;
}

export async function requirePlatformAdmin(): Promise<PlatformAdminIdentity> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    throw new AuthenticationError();
  }

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("platform_admins")
    .select("user_id")
    .eq("user_id", user.id)
    .maybeSingle();

  if (error) {
    logger.error("Platform admin lookup failed", {
      userId: user.id,
      code: error.code ?? "LOOKUP_FAILED",
    });
    throw new AuthorizationError();
  }

  const row = data as { user_id: string } | null;
  if (!row || row.user_id !== user.id) {
    throw new AuthorizationError();
  }

  return { userId: user.id };
}
