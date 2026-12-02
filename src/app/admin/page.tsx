import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthenticationError, AuthorizationError } from "@/lib/errors";
import { requirePlatformAdmin } from "@/modules/platform-admin/require-platform-admin";

export const metadata: Metadata = {
  title: "Platform admin",
};

export default async function AdminHomePage() {
  try {
    await requirePlatformAdmin();
  } catch (error) {
    if (error instanceof AuthenticationError) {
      redirect("/login?redirect=/admin");
    }
    if (error instanceof AuthorizationError) {
      redirect("/admin/bootstrap");
    }
    throw error;
  }

  return (
    <main className="min-h-[100dvh] bg-background px-4 py-16">
      <div className="mx-auto w-full max-w-md space-y-3">
        <h1 className="text-2xl font-semibold tracking-tight">Platform admin</h1>
        <p className="text-sm text-muted-foreground">
          Platform administration is available for this session.
        </p>
      </div>
    </main>
  );
}
