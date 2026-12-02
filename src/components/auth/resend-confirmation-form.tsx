"use client";

import { useActionState, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  resendSignupConfirmationAction,
  type AuthActionResult,
} from "@/modules/auth/actions";

const initialState: AuthActionResult = {};

export interface ResendConfirmationFormProps {
  email: string;
}

export function ResendConfirmationForm({ email }: ResendConfirmationFormProps) {
  const [state, action, isPending] = useActionState(
    resendSignupConfirmationAction,
    initialState
  );
  const [secondsLeft, setSecondsLeft] = useState(0);

  useEffect(() => {
    if (
      typeof state.retryAfterSeconds === "number" &&
      state.retryAfterSeconds > 0
    ) {
      setSecondsLeft(state.retryAfterSeconds);
    }
  }, [state.retryAfterSeconds, state.success, state.error]);

  useEffect(() => {
    if (secondsLeft <= 0) return;
    const timer = window.setInterval(() => {
      setSecondsLeft((current) => (current > 0 ? current - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [secondsLeft]);

  const cooldownActive = secondsLeft > 0;
  const disabled = isPending || cooldownActive;

  return (
    <form action={action} className="mt-6 space-y-4 text-left">
      <div className="space-y-1.5">
        <Label htmlFor="resend-email">Email address</Label>
        <p
          id="resend-email"
          className="rounded-md border border-input bg-muted/40 px-3 py-2 text-sm"
        >
          {email}
        </p>
        <p className="text-xs text-muted-foreground">
          Confirmation emails are sent only to the address used at signup. This
          cannot be changed here.
        </p>
      </div>

      {state.error ? (
        <div
          id="resend-email-status"
          className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive"
          role="alert"
        >
          {state.error}
        </div>
      ) : null}

      {state.success ? (
        <div
          id="resend-email-success"
          className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-700"
          role="status"
        >
          {state.success}
        </div>
      ) : null}

      {cooldownActive ? (
        <p className="text-xs text-muted-foreground" role="status">
          You can request another email in {secondsLeft} second
          {secondsLeft === 1 ? "" : "s"}.
        </p>
      ) : null}

      <Button type="submit" className="w-full" disabled={disabled}>
        {isPending
          ? "Sending…"
          : cooldownActive
            ? `Resend available in ${secondsLeft}s`
            : "Resend confirmation email"}
      </Button>
    </form>
  );
}
