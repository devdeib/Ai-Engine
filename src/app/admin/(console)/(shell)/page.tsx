import type { Metadata } from "next";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { guardPlatformAdminPage } from "@/modules/platform-admin/guard-platform-admin-page";

export const metadata: Metadata = {
  title: "Platform Overview",
};

export default async function AdminHomePage() {
  const identity = await guardPlatformAdminPage("/admin");

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">Platform Overview</h1>
        <p className="max-w-2xl text-sm text-muted-foreground">
          This is the central ZEUS platform administration area. It is separate
          from a company workspace and is available only to platform
          administrators.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Current platform administrator</CardTitle>
          <CardDescription>
            This identity comes from the signed-in session.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {identity.displayName ? (
            <div className="flex justify-between gap-4 text-sm">
              <span className="text-muted-foreground">Name</span>
              <span className="text-right">{identity.displayName}</span>
            </div>
          ) : null}
          {identity.email ? (
            <div className="flex justify-between gap-4 border-t pt-3 text-sm">
              <span className="text-muted-foreground">Email</span>
              <span className="text-right break-all">{identity.email}</span>
            </div>
          ) : null}
          {!identity.displayName && !identity.email ? (
            <p className="text-sm">Signed-in platform administrator</p>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Later phases</CardTitle>
          <CardDescription>
            Organization management and audit monitoring will be introduced in
            later phases.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="space-y-2 text-sm text-muted-foreground">
            <li>Organizations — coming in a later phase.</li>
            <li>Audit log — coming in a later phase.</li>
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
