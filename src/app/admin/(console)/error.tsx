"use client";

import { AlertCircle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

const MESSAGE = "Platform administration is temporarily unavailable.";

/**
 * Fallback for the platform-admin console.
 *
 * `retry` asks the App Router to refresh the segment and render it again.
 * Next rethrows redirect and not-found control flow before this component
 * renders, so an authentication or authorization redirect is not shown here
 * and is not turned into a successful page.
 */
export default function AdminConsoleError({
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return (
    <main className="flex min-h-[100dvh] items-center justify-center bg-background px-4 py-16">
      <div className="w-full max-w-md text-center">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-lg border border-border bg-card">
          <AlertCircle
            className="h-5 w-5 text-destructive"
            strokeWidth={1.75}
            aria-hidden="true"
          />
        </div>
        <h1 className="text-xl font-semibold tracking-tight">
          Platform administration is unavailable
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">{MESSAGE}</p>
        <Button
          type="button"
          variant="outline"
          className="mt-6"
          onClick={() => retry()}
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          Try again
        </Button>
      </div>
    </main>
  );
}
