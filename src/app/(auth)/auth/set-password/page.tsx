import type { Metadata } from "next";
import { SetPasswordForm } from "@/components/auth/set-password-form";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Set password" };
export const dynamic = "force-dynamic";

export default async function SetPasswordPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return (
      <div className="text-center">
        <h1 className="text-2xl font-semibold tracking-tight">Session required</h1>
        <p className="mt-3 text-sm text-muted-foreground">
          Open the confirmation link from your email before setting a password.
        </p>
        <a
          href="/login"
          className="mt-6 inline-block text-sm font-medium text-primary hover:text-zeus-blue hover:underline underline-offset-4"
        >
          Return to sign in
        </a>
      </div>
    );
  }

  return (
    <div>
      <div className="mb-6 text-center">
        <h1 className="text-2xl font-semibold tracking-tight">Set your password</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Choose a password for your ZEUS account.
        </p>
      </div>
      <SetPasswordForm />
    </div>
  );
}
