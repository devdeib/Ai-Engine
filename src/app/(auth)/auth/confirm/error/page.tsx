import type { Metadata } from "next";
import type { ConfirmFailureReason } from "@/modules/auth/confirm-link";

export const metadata: Metadata = { title: "Confirmation link" };

const MESSAGES: Record<ConfirmFailureReason, string> = {
  missing: "This confirmation link is incomplete. Ask an operator for a new recovery email.",
  unsupported:
    "This confirmation link type is not supported. Ask an operator for a new recovery email.",
  invalid: "This confirmation link is invalid. Ask an operator for a new recovery email.",
  expired:
    "This link has expired or was already used. For signup verification, request a new confirmation email from the check-email page. For invites or password recovery, ask an operator for a fresh email.",
};

export default async function ConfirmErrorPage({
  searchParams,
}: {
  searchParams: Promise<{ reason?: string }>;
}) {
  const { reason } = await searchParams;
  const message =
    reason && reason in MESSAGES
      ? MESSAGES[reason as ConfirmFailureReason]
      : MESSAGES.invalid;

  return (
    <div className="text-center">
      <h1 className="text-2xl font-semibold tracking-tight">Link not valid</h1>
      <p className="mt-3 text-sm text-muted-foreground">{message}</p>
      <div className="mt-6 flex flex-col items-center gap-3 text-sm">
        <a
          href="/auth/check-email"
          className="font-medium text-primary hover:text-zeus-blue hover:underline underline-offset-4"
        >
          Request a new confirmation email
        </a>
        <a
          href="/login"
          className="font-medium text-primary hover:text-zeus-blue hover:underline underline-offset-4"
        >
          Return to sign in
        </a>
      </div>
    </div>
  );
}
