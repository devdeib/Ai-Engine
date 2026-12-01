import type { Metadata } from "next";

export const metadata: Metadata = { title: "Verify your email" };
export const dynamic = "force-dynamic";

export default function CheckEmailPage() {
  return (
    <div className="text-center">
      <h1 className="text-2xl font-semibold tracking-tight">
        Check your email
      </h1>
      <p className="mt-3 text-sm text-muted-foreground">
        We sent a verification link to confirm your ZEUS account. Open that
        email and follow the link to finish signing up.
      </p>
      <p className="mt-3 text-sm text-muted-foreground">
        After you verify, you can return here and sign in to ZEUS.
      </p>
      <p className="mt-3 text-sm text-muted-foreground">
        If the link has expired or was already used, create a new account with
        the same email or ask an operator for a fresh invite. Verification
        links can only be used once.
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
