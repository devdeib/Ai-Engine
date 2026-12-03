import type { Metadata } from "next";
import { AuditLogView } from "@/components/admin/audit-log-view";
import { listPlatformAuditEvents } from "@/modules/platform-admin/audit-log";
import { guardPlatformAdminPage } from "@/modules/platform-admin/guard-platform-admin-page";

export const metadata: Metadata = {
  title: "Audit Log",
};

export default async function AdminAuditPage({
  searchParams,
}: {
  searchParams: Promise<{
    page?: string;
    pageSize?: string;
    source?: string;
    actorType?: string;
    action?: string;
    organizationId?: string;
  }>;
}) {
  await guardPlatformAdminPage("/admin/audit");
  const params = await searchParams;
  const log = await listPlatformAuditEvents(params);
  return <AuditLogView log={log} />;
}
