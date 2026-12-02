import type { Metadata } from "next";
import { ResendConfirmationForm } from "@/components/auth/resend-confirmation-form";
import { readPendingConfirmationEmail } from "@/modules/auth/pending-confirmation-cookie";
import { MISSING_PENDING_CONFIRMATION_EMAIL_MESSAGE } from "@/modules/auth/resend-confirmation";

export const metadata: Metadata = { title: "Verify your email" };
export const dynamic = "force-dynamic";

export default async function CheckEmailPage() {
  const boundEmail = await readPendingConfirmationEmail();

  return (
    <div>
      <div className="text-center">
        <h1 className="text-2xl font-semibold tracking-tight">
          Check your email
        </h1>
        <p className="mt-3 text-sm text-muted-foreground">
          We sent a verification link after you signed up. Open that email and
          follow the link to confirm your ZEUS account.
        </p>
        <p className="mt-3 text-sm text-muted-foreground">
          Check your inbox and spam folder. After you verify, return to sign in.
        </p>
        <p className="mt-3 text-sm text-muted-foreground">
          If the link expired or was already used, request another confirmation
          email below. Verification links can only be used once.
        </p>
      </div>

      {boundEmail ? (
        <ResendConfirmationForm email={boundEmail} />
      ) : (
        <div className="mt-6 space-y-3 text-center">
          <p className="text-sm text-destructive" role="alert">
            {MISSING_PENDING_CONFIRMATION_EMAIL_MESSAGE}
          </p>
          <a
            href="/sign-up"
            className="inline-block text-sm font-medium text-primary hover:text-zeus-blue hover:underline underline-offset-4"
          >
            Restart signup
          </a>
        </div>
      )}

      <p className="mt-6 text-center text-sm text-muted-foreground">
        Already verified?{" "}
        <a
          href="/login"
          className="font-medium text-primary hover:text-zeus-blue hover:underline underline-offset-4"
        >
          Return to sign in
        </a>
      </p>
    </div>
  );
}
