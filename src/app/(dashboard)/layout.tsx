import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import {
  getCurrentProfile,
  getOrganizationResolution,
  getUserOrganizations,
} from "@/modules/auth/queries";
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

  const resolution = await getOrganizationResolution(organizations);

  return (
    <DashboardShell
      profile={profile}
      organizations={resolution.accessible}
      currentOrganization={resolution.current}
      isPlatformAdmin={isPlatformAdmin}
    >
      {resolution.accessDenied ? (
        <p className="text-muted-foreground">
          You do not have access to this organization.
        </p>
      ) : (
        children
      )}
    </DashboardShell>
  );
}
