"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { TenantAccessError } from "@/lib/errors";
import { getUserOrganizations } from "@/modules/auth/queries";
import { assertOrganizationEntitlement } from "@/modules/entitlements/enforce";
import { CURRENT_ORGANIZATION_COOKIE } from "@/modules/organizations/current-organization";

export async function setCurrentOrganizationAction(
  organizationId: string
): Promise<void> {
  const organizations = await getUserOrganizations();
  const allowed = organizations.some((organization) => organization.id === organizationId);
  if (!allowed) {
    return;
  }

  try {
    await assertOrganizationEntitlement(organizationId);
  } catch (error) {
    unstable_rethrow(error);
    if (error instanceof TenantAccessError) {
      return;
    }
    throw error;
  }

  const cookieStore = await cookies();
  cookieStore.set(CURRENT_ORGANIZATION_COOKIE, organizationId, {
    path: "/",
    sameSite: "lax",
    httpOnly: true,
  });
  revalidatePath("/dashboard");
}
