import { redirect, unstable_rethrow } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { TenantAccessError } from "@/lib/errors";
import {
  getCurrentProfile,
  getCurrentOrganization,
  getUserOrganizations,
} from "@/modules/auth/queries";
import { assertOrganizationEntitlement } from "@/modules/entitlements/enforce";
import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import { isEmailConfirmed } from "@/modules/auth/email-confirmation";
import { isCurrentUserPlatformAdmin } from "@/modules/platform-admin/dashboard-shortcut";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  if (!isEmailConfirmed(user)) {
    redirect("/auth/check-email");
  }

  const [profile, organizations, isPlatformAdmin] = await Promise.all([
    getCurrentProfile(),
    getUserOrganizations(),
    isCurrentUserPlatformAdmin(),
  ]);

  const currentOrg = await getCurrentOrganization(organizations);
  let organizationAccessDenied = false;

  if (currentOrg) {
    try {
      await assertOrganizationEntitlement(currentOrg.id);
    } catch (error) {
      unstable_rethrow(error);
      if (error instanceof TenantAccessError) {
        organizationAccessDenied = true;
      } else {
        throw error;
      }
    }
  }

  return (
    <DashboardShell
      profile={profile}
      organizations={organizations}
      currentOrganization={currentOrg}
      isPlatformAdmin={isPlatformAdmin}
    >
      {organizationAccessDenied ? (
        <p className="text-muted-foreground">
          You do not have access to this organization.
        </p>
      ) : (
        children
      )}
    </DashboardShell>
  );
}
