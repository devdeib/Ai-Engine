import type { Metadata } from "next";
import { Building2 } from "lucide-react";
import { ComingSoon } from "@/components/shared/coming-soon";
import { guardPlatformAdminPage } from "@/modules/platform-admin/guard-platform-admin-page";

export const metadata: Metadata = {
  title: "Organizations",
};

export default async function AdminOrganizationsPage() {
  await guardPlatformAdminPage("/admin/organizations");

  return (
    <ComingSoon
      title="Organizations"
      description="Coming in a later phase. Organization management is not available yet, and this page does not list companies."
      icon={Building2}
    />
  );
}
