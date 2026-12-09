"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  reactivateOrganizationAccess,
  suspendOrganizationAccess,
} from "@/modules/platform-admin/organization-access";
import type { PlatformOrganizationEntitlementStatus } from "@/modules/platform-admin/organizations";

const REASON_MAX = 500;

export function OrganizationLifecycleControls({
  organizationId,
  status,
  accessSource,
}: {
  organizationId: string;
  status: PlatformOrganizationEntitlementStatus;
  accessSource: string | null;
}) {
  const router = useRouter();
  const suspending = status !== "suspended";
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
      const result = suspending
        ? await suspendOrganizationAccess({ organizationId, reason: trimmed })
        : await reactivateOrganizationAccess({ organizationId, reason: trimmed });
      if (!result.ok) {
        setFeedback({ tone: "error", message: result.error.message });
        return;
      }
      setReason("");
      setFeedback({
        tone: "success",
        message: suspending
          ? "Organization suspended. Company data is unchanged."
          : "Organization reactivated.",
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

  const reasonLabel = suspending ? "Suspension reason" : "Reactivation reason";

  return (
    <form onSubmit={onSubmit} className="mt-4 space-y-3 border-t border-border pt-4">
      <p className="text-sm text-muted-foreground">
        {suspending
          ? "Suspending blocks company access. Company data is not deleted."
          : accessSource === "none"
            ? "Reactivation does not grant access when the organization has no access source."
            : "Reactivation restores access only when an access source is already recorded."}
      </p>
      <div className="space-y-1.5">
        <Label htmlFor="organization-lifecycle-reason">{reasonLabel}</Label>
        <textarea
          id="organization-lifecycle-reason"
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
      <Button type="submit" variant="outline" disabled={pending} aria-busy={pending}>
        {pending
          ? suspending
            ? "Suspending organization..."
            : "Reactivating organization..."
          : suspending
            ? "Suspend organization"
            : "Reactivate organization"}
      </Button>
    </form>
  );
}
