import type { Metadata } from "next";
import { ScrollText } from "lucide-react";
import { ComingSoon } from "@/components/shared/coming-soon";
import { guardPlatformAdminPage } from "@/modules/platform-admin/guard-platform-admin-page";

export const metadata: Metadata = {
  title: "Audit Log",
};

export default async function AdminAuditPage() {
  await guardPlatformAdminPage("/admin/audit");

  return (
    <ComingSoon
      title="Audit Log"
      description="Coming in a later phase. Administrative events are not shown here yet."
      icon={ScrollText}
    />
  );
}