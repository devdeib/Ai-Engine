import type { Metadata } from "next";
import { z } from "zod";
import {
  OrganizationDetailsUnavailable,
  OrganizationDetailsView,
} from "@/components/admin/organization-details-view";
import { guardPlatformAdminPage } from "@/modules/platform-admin/guard-platform-admin-page";
import { getPlatformOrganizationDetails } from "@/modules/platform-admin/organization-details";

export const metadata: Metadata = {
  title: "Organization",
};

export default async function AdminOrganizationDetailsPage({
  params,
}: {
  params: Promise<{ organizationId: string }>;
}) {
  const { organizationId } = await params;
  const returnPath = z.string().uuid().safeParse(organizationId).success
    ? `/admin/organizations/${organizationId}`
    : "/admin/organizations";
  await guardPlatformAdminPage(returnPath);

  const result = await getPlatformOrganizationDetails(organizationId);
  if (result.status === "invalid") {
    return <OrganizationDetailsUnavailable title="Organization not found" />;
  }
  if (result.status === "missing") {
    return <OrganizationDetailsUnavailable title="Organization not found" />;
  }

  return (
    <OrganizationDetailsView
      organizationId={organizationId}
      details={result.details}
    />
  );
}
