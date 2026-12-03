/**
 * Whether the signed-in tenant may see the dashboard shortcut to /admin.
 *
 * This does not grant access. /admin still calls requirePlatformAdmin().
 * A non-admin or a failed lookup returns false so the tenant dashboard
 * stays usable and the shortcut stays hidden.
 */
import "server-only";
import { unstable_rethrow } from "next/navigation";
import {
  AuthenticationError,
  AuthorizationError,
  OperationalError,
} from "@/lib/errors";
import { logger } from "@/lib/logger";
import { requirePlatformAdmin } from "@/modules/platform-admin/require-platform-admin";

export async function isCurrentUserPlatformAdmin(): Promise<boolean> {
  try {
    await requirePlatformAdmin();
    return true;
  } catch (error) {
    unstable_rethrow(error);
    if (
      error instanceof AuthenticationError ||
      error instanceof AuthorizationError ||
      error instanceof OperationalError
    ) {
      return false;
    }
    logger.error("Platform admin shortcut lookup failed", {
      code: "SHORTCUT_FAILED",
    });
    return false;
  }
}
