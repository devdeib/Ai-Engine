import type { ReactNode } from "react";
import { AdminShell } from "@/components/admin/admin-shell";
import { guardPlatformAdminPage } from "@/modules/platform-admin/guard-platform-admin-page";

export default async function AdminConsoleLayout({
  children,
}: {
  children: ReactNode;
}) {
  const identity = await guardPlatformAdminPage("/admin");

  return (
    <AdminShell email={identity.email} displayName={identity.displayName}>
      {children}
    </AdminShell>
  );
}
