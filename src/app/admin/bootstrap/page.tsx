import type { Metadata } from "next";
import { bootstrapFirstPlatformAdmin } from "@/modules/platform-admin/bootstrap";
import { BootstrapForm } from "@/app/admin/bootstrap/bootstrap-form";

export const metadata: Metadata = {
  title: "Platform admin bootstrap",
};

export default function BootstrapPage() {
  return (
    <main className="min-h-[100dvh] bg-background px-4 py-16">
      <div className="mx-auto w-full max-w-md space-y-6">
        <div className="space-y-2">
          <h1 className="text-2xl font-semibold tracking-tight">
            Platform admin bootstrap
          </h1>
          <p className="text-sm text-muted-foreground">
            This one-time action uses the account you are signed in with. It
            does not accept another user id.
          </p>
        </div>
        <BootstrapForm action={bootstrapFirstPlatformAdmin} />
      </div>
    </main>
  );
}
