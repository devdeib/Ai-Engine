"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  grantOrganizationAccess,
  revokeOrganizationAccess,
} from "@/modules/platform-admin/organization-access";
import type { PlatformOrganizationEntitlementStatus } from "@/modules/platform-admin/organizations";

const REASON_MAX = 500;

export function OrganizationAccessControls({
  organizationId,
  status,
  accessSource,
}: {
  organizationId: string;
  status: PlatformOrganizationEntitlementStatus;
  accessSource: string | null;
}) {
  const router = useRouter();
  const granting = accessSource !== "manual_grant";
  const submissionLock = useRef(false);
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submissionLock.current) {
      return;
    }
    submissionLock.current = true;
    setPending(true);

    try {
      const trimmed = reason.trim();
      if (trimmed.length < 1) {
        setFeedback({ tone: "error", message: "A reason is required." });
        return;
      }
      if (trimmed.length > REASON_MAX) {
        setFeedback({
          tone: "error",
          message: "The reason must be 500 characters or fewer.",
        });
        return;
      }

      setFeedback(null);
      const result = granting
        ? await grantOrganizationAccess({ organizationId, reason: trimmed })
        : await revokeOrganizationAccess({ organizationId, reason: trimmed });
      if (!result.ok) {
        setFeedback({ tone: "error", message: result.error.message });
        return;
      }
      setReason("");
      setFeedback({
        tone: "success",
        message: granting
          ? result.data.status === "suspended"
            ? "Free access granted. The organization remains suspended."
            : "Free access granted."
          : "Free access revoked.",
      });
      router.refresh();
    } catch {
      setFeedback({
        tone: "error",
        message: "Platform administration is temporarily unavailable.",
      });
    } finally {
      submissionLock.current = false;
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="mt-4 space-y-3 border-t border-border pt-4">
      {granting && status === "suspended" ? (
        <p className="text-sm text-muted-foreground">
          Granting access does not remove the suspension. Reactivation remains
          a separate operation.
        </p>
      ) : null}
      <div className="space-y-1.5">
        <Label htmlFor="organization-access-reason">Reason</Label>
        <textarea
          id="organization-access-reason"
          name="reason"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          required
          maxLength={REASON_MAX}
          rows={3}
          disabled={pending}
          className="flex w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
        />
      </div>
      {feedback ? (
        <p
          role="status"
          className={
            feedback.tone === "error"
              ? "text-sm text-destructive"
              : "text-sm text-foreground"
          }
        >
          {feedback.message}
        </p>
      ) : null}
      <Button
        type="submit"
        variant={granting ? "default" : "outline"}
        disabled={pending}
        aria-busy={pending}
      >
        {pending
          ? granting
            ? "Granting access..."
            : "Revoking access..."
          : granting
            ? "Grant access"
            : "Revoke access"}
      </Button>
    </form>
  );
}
