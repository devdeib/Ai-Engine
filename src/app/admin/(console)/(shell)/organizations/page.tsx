import type { Metadata } from "next";
import { OrganizationsDirectory } from "@/components/admin/organizations-directory";
import { guardPlatformAdminPage } from "@/modules/platform-admin/guard-platform-admin-page";
import { listPlatformOrganizations } from "@/modules/platform-admin/organizations";

export const metadata: Metadata = {
  title: "Organizations",
};

export default async function AdminOrganizationsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; pageSize?: string }>;
}) {
  await guardPlatformAdminPage("/admin/organizations");
  const params = await searchParams;
  const directory = await listPlatformOrganizations({
    page: params.page,
    pageSize: params.pageSize,
  });

  return <OrganizationsDirectory directory={directory} />;
}
