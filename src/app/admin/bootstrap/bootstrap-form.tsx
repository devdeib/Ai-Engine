"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";

export interface BootstrapFormState {
  ok: boolean;
  message: string;
}

type BootstrapAction = (input?: unknown) => Promise<BootstrapFormState>;

const genericFailure: BootstrapFormState = {
  ok: false,
  message: "Platform admin bootstrap could not be completed.",
};

export function BootstrapForm({ action }: { action: BootstrapAction }) {
  const [state, formAction, isPending] = useActionState(
    async (_previous: BootstrapFormState | null, formData: FormData) => {
      try {
        return await action(formData);
      } catch {
        return genericFailure;
      }
    },
    null
  );

  return (
    <form action={formAction} method="post" className="space-y-4">
      {state && (
        <div
          role="status"
          className={
            state.ok
              ? "rounded-md bg-primary/10 px-3 py-2 text-sm text-foreground"
              : "rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive"
          }
        >
          {state.message}
        </div>
      )}
      <Button type="submit" className="w-full" disabled={isPending}>
        {isPending ? "Bootstrapping..." : "Bootstrap platform admin"}
      </Button>
    </form>
  );
}
