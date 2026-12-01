"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { signUpAction, type AuthActionResult } from "@/modules/auth/actions";
import {
  SIGNUP_INDUSTRIES,
  SIGNUP_INDUSTRY_LABELS,
} from "@/modules/auth/signup-schema";
import { cn } from "@/lib/utils";

const initialState: AuthActionResult = {};

const selectClass = cn(
  "flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1",
  "text-sm shadow-sm transition-colors focus-visible:outline-none",
  "focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
);

const textareaClass = cn(
  "flex min-h-[72px] w-full rounded-md border border-input bg-transparent px-3 py-2",
  "text-sm shadow-sm transition-colors placeholder:text-muted-foreground",
  "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
  "disabled:cursor-not-allowed disabled:opacity-50 resize-y"
);

function FieldError({ errors }: { errors?: string[] }) {
  if (!errors?.length) return null;
  return (
    <p className="text-xs text-destructive" role="alert">
      {errors[0]}
    </p>
  );
}

export function SignUpForm() {
  const [state, action, isPending] = useActionState(signUpAction, initialState);

  return (
    <form action={action} className="space-y-5">
      {state.error && (
        <div className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {state.error}
        </div>
      )}

      <fieldset className="space-y-3">
        <legend className="text-xs font-semibold tracking-[0.12em] uppercase text-muted-foreground">
          Your account
        </legend>

        <div className="space-y-1.5">
          <Label htmlFor="fullName">Full name</Label>
          <Input
            id="fullName"
            name="fullName"
            type="text"
            autoComplete="name"
            placeholder="Your name"
            required
            disabled={isPending}
          />
          <FieldError errors={state.fieldErrors?.fullName} />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="email">Work email</Label>
          <Input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            placeholder="you@company.com"
            required
            disabled={isPending}
          />
          <FieldError errors={state.fieldErrors?.email} />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="password">Password</Label>
          <Input
            id="password"
            name="password"
            type="password"
            autoComplete="new-password"
            placeholder="Min. 8 characters"
            required
            disabled={isPending}
          />
          <FieldError errors={state.fieldErrors?.password} />
        </div>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="text-xs font-semibold tracking-[0.12em] uppercase text-muted-foreground">
          Company
        </legend>

        <div className="space-y-1.5">
          <Label htmlFor="companyName">Company name</Label>
          <Input
            id="companyName"
            name="companyName"
            type="text"
            autoComplete="organization"
            placeholder="Acme Realty"
            required
            disabled={isPending}
          />
          <FieldError errors={state.fieldErrors?.companyName} />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="industry">Industry</Label>
          <select
            id="industry"
            name="industry"
            className={selectClass}
            required
            disabled={isPending}
            defaultValue=""
          >
            <option value="" disabled>
              Select industry
            </option>
            {SIGNUP_INDUSTRIES.map((industry) => (
              <option key={industry} value={industry}>
                {SIGNUP_INDUSTRY_LABELS[industry]}
              </option>
            ))}
          </select>
          <FieldError errors={state.fieldErrors?.industry} />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="country">Country</Label>
            <Input
              id="country"
              name="country"
              type="text"
              autoComplete="country-name"
              placeholder="United Arab Emirates"
              required
              disabled={isPending}
            />
            <FieldError errors={state.fieldErrors?.country} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="city">City (optional)</Label>
            <Input
              id="city"
              name="city"
              type="text"
              autoComplete="address-level2"
              placeholder="Dubai"
              disabled={isPending}
            />
            <FieldError errors={state.fieldErrors?.city} />
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="website">Company website (optional)</Label>
          <Input
            id="website"
            name="website"
            type="url"
            autoComplete="url"
            placeholder="https://example.com"
            disabled={isPending}
          />
          <FieldError errors={state.fieldErrors?.website} />
        </div>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="text-xs font-semibold tracking-[0.12em] uppercase text-muted-foreground">
          Business context
          <span className="ml-2 font-normal normal-case tracking-normal text-muted-foreground/80">
            optional
          </span>
        </legend>

        <div className="space-y-1.5">
          <Label htmlFor="businessDescription">Business description</Label>
          <textarea
            id="businessDescription"
            name="businessDescription"
            className={textareaClass}
            placeholder="What your company does"
            disabled={isPending}
            rows={2}
            maxLength={2000}
          />
          <FieldError errors={state.fieldErrors?.businessDescription} />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="offeringSummary">Products or services</Label>
          <textarea
            id="offeringSummary"
            name="offeringSummary"
            className={textareaClass}
            placeholder="What you sell to customers"
            disabled={isPending}
            rows={2}
            maxLength={2000}
          />
          <FieldError errors={state.fieldErrors?.offeringSummary} />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="targetCustomers">Target customers</Label>
          <textarea
            id="targetCustomers"
            name="targetCustomers"
            className={textareaClass}
            placeholder="Who you sell to"
            disabled={isPending}
            rows={2}
            maxLength={1000}
          />
          <FieldError errors={state.fieldErrors?.targetCustomers} />
        </div>
      </fieldset>

      <Button type="submit" className="w-full" disabled={isPending}>
        {isPending ? "Creating account..." : "Create account"}
      </Button>
    </form>
  );
}
