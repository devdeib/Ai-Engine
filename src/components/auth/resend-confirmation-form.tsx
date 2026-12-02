"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  resendSignupConfirmationAction,
  type AuthActionResult,
} from "@/modules/auth/actions";

const initialState: AuthActionResult = {};

export function ResendConfirmationForm() {
  const [state, action, isPending] = useActionState(
    resendSignupConfirmationAction,
    initialState
  );

  return (
    <form action={action} className="mt-6 space-y-4 text-left">
      <div className="space-y-1.5">
        <Label htmlFor="resend-email">Email address</Label>
        <Input
          id="resend-email"
          name="email"
          type="email"
          autoComplete="email"
          placeholder="you@company.com"
          required
          disabled={isPending}
          aria-describedby={
            state.fieldErrors?.email
              ? "resend-email-error"
              : state.success
                ? "resend-email-success"
                : state.error
                  ? "resend-email-status"
                  : undefined
          }
        />
        {state.fieldErrors?.email ? (
          <p id="resend-email-error" className="text-xs text-destructive" role="alert">
            {state.fieldErrors.email[0]}
          </p>
        ) : null}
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

      <Button type="submit" className="w-full" disabled={isPending}>
        {isPending ? "Sending…" : "Resend confirmation email"}
      </Button>
    </form>
  );
}
