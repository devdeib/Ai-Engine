/**
 * Server-side platform-admin authorization.
 *
 * The session user id from getUser() is the only identity that is checked.
 * Organization membership and organization role are not platform privileges.
 *
 * A missing session is an authentication failure.
 * A confirmed user with no platform_admins row is an authorization failure.
 * A database, network, or query failure is an operational failure.
 */
import "server-only";
import { cache } from "react";
import { unstable_rethrow } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  AuthenticationError,
  AuthorizationError,
  OperationalError,
} from "@/lib/errors";
import { logger } from "@/lib/logger";

const PLATFORM_ADMIN_UNAVAILABLE =
  "Platform administration is temporarily unavailable.";

export interface PlatformAdminIdentity {
  userId: string;
  email: string | null;
  displayName: string | null;
}

interface SessionError {
  name?: string;
  code?: string;
  message?: string;
}

function isMissingSession(error: SessionError): boolean {
  return (
    error.name === "AuthSessionMissingError" ||
    error.message === "Auth session missing!"
  );
}

function safeCode(error: SessionError | { code?: string }, fallback: string): string {
  const code =
    ("code" in error && typeof error.code === "string" && error.code) ||
    ("name" in error && typeof error.name === "string" && error.name) ||
    fallback;
  return code.slice(0, 64);
}

function sessionEmail(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const email = value.trim();
  if (email.length === 0 || email.length > 320 || !email.includes("@")) {
    return null;
  }
  return email;
}

async function readOwnDisplayName(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string
): Promise<string | null> {
  try {
    const result = await supabase
      .from("profiles")
      .select("display_name")
      .eq("id", userId)
      .maybeSingle();

    // Hand-written Database types omit Relationships, so a column
    // projection infers `never`. The row is still only display_name.
    const data = result.data as { display_name?: string } | null;
    if (result.error || !data || typeof data.display_name !== "string") {
      return null;
    }

    const name = data.display_name.trim();
    return name.length > 0 ? name : null;
  } catch {
    return null;
  }
}

async function loadPlatformAdmin(): Promise<PlatformAdminIdentity> {
  let supabase: Awaited<ReturnType<typeof createClient>>;
  try {
    supabase = await createClient();
  } catch (error) {
    // cookies() during static generation is a framework signal, not an outage.
    unstable_rethrow(error);
    logger.error("Platform admin session lookup failed", {
      code: "CLIENT_CONSTRUCTION_FAILED",
    });
    throw new OperationalError(PLATFORM_ADMIN_UNAVAILABLE);
  }

  let session: {
    data: { user: { id: string; email?: string | null } | null };
    error: SessionError | null;
  };
  try {
    session = await supabase.auth.getUser();
  } catch (error) {
    unstable_rethrow(error);
    logger.error("Platform admin session lookup failed", {
      code: "SESSION_LOOKUP_FAILED",
    });
    throw new OperationalError(PLATFORM_ADMIN_UNAVAILABLE);
  }

  const user = session.data.user;
  if (!user) {
    if (session.error && !isMissingSession(session.error)) {
      logger.error("Platform admin session lookup failed", {
        code: safeCode(session.error, "SESSION_LOOKUP_FAILED"),
      });
      throw new OperationalError(PLATFORM_ADMIN_UNAVAILABLE);
    }
    throw new AuthenticationError();
  }

  let row: { user_id: string } | null;
  let lookupError: { code?: string; message?: string } | null;
  try {
    const admin = createAdminClient();
    const result = await admin
      .from("platform_admins")
      .select("user_id")
      .eq("user_id", user.id)
      .maybeSingle();
    row = result.data as { user_id: string } | null;
    lookupError = result.error;
  } catch (error) {
    unstable_rethrow(error);
    logger.error("Platform admin lookup failed", {
      userId: user.id,
      code: "LOOKUP_FAILED",
    });
    throw new OperationalError(PLATFORM_ADMIN_UNAVAILABLE);
  }

  if (lookupError) {
    logger.error("Platform admin lookup failed", {
      userId: user.id,
      code: lookupError.code ?? "LOOKUP_FAILED",
    });
    throw new OperationalError(PLATFORM_ADMIN_UNAVAILABLE);
  }

  if (!row || row.user_id !== user.id) {
    throw new AuthorizationError();
  }

  return {
    userId: user.id,
    email: sessionEmail(user.email),
    displayName: await readOwnDisplayName(supabase, user.id),
  };
}

/**
 * One lookup per server render. React's cache() stores the result on the
 * request dispatcher Next.js installs for that render. It is not a
 * persistent cache, has no revalidation key, and does not keep a
 * module-level map. A later request runs the lookup again. Without that
 * dispatcher the function is called every time, so tests and direct calls
 * still execute the authorization check.
 */
export const requirePlatformAdmin = cache(loadPlatformAdmin);
