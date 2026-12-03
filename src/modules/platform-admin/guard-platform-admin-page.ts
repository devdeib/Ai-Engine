/**
 * Page gate for the platform-admin console.
 *
 * Authentication and authorization redirects stay here.
 * Operational failures propagate with a generic message.
 */
import "server-only";
import { redirect } from "next/navigation";
import { AuthenticationError, AuthorizationError } from "@/lib/errors";
import {
  requirePlatformAdmin,
  type PlatformAdminIdentity,
} from "@/modules/platform-admin/require-platform-admin";

function safeAdminReturnPath(returnPath: string): string {
  if (
    returnPath.startsWith("/admin") &&
    !returnPath.startsWith("//") &&
    !returnPath.includes("?") &&
    !returnPath.includes("#") &&
    !returnPath.includes("\\")
  ) {
    return returnPath;
  }
  return "/admin";
}

export async function guardPlatformAdminPage(
  returnPath: string
): Promise<PlatformAdminIdentity> {
  try {
    return await requirePlatformAdmin();
  } catch (error) {
    if (error instanceof AuthenticationError) {
      redirect(`/login?redirect=${safeAdminReturnPath(returnPath)}`);
    }
    if (error instanceof AuthorizationError) {
      redirect("/admin/bootstrap");
    }
    throw error;
  }
}
