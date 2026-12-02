/**
 * Server-only environment configuration.
 *
 * This file must ONLY be imported in server-side code:
 * - API route handlers (app/api/*)
 * - Server Actions
 * - Server Components that call server-only functions
 * - lib/supabase/admin.ts
 *
 * Importing this in a Client Component or a file that gets bundled for the
 * browser will cause a build error (intentional — Next.js "server-only" guard).
 */
import "server-only";
import { z } from "zod";

function isProductionRuntime(): boolean {
  return (
    process.env.NODE_ENV === "production" ||
    process.env.VERCEL_ENV === "production"
  );
}

const serverEnvSchema = z
  .object({
    SUPABASE_SERVICE_ROLE_KEY: z
      .string()
      .min(1, "SUPABASE_SERVICE_ROLE_KEY is required"),
    PENDING_CONFIRMATION_SECRET: z.string().optional(),
  })
  .superRefine((value, ctx) => {
    const secret = value.PENDING_CONFIRMATION_SECRET?.trim() ?? "";
    if (isProductionRuntime()) {
      if (secret.length < 32) {
        ctx.addIssue({
          code: "custom",
          path: ["PENDING_CONFIRMATION_SECRET"],
          message:
            "PENDING_CONFIRMATION_SECRET is required in production (min 32 characters). Do not fall back to SUPABASE_SERVICE_ROLE_KEY.",
        });
      }
      return;
    }
    if (secret.length > 0 && secret.length < 32) {
      ctx.addIssue({
        code: "custom",
        path: ["PENDING_CONFIRMATION_SECRET"],
        message:
          "PENDING_CONFIRMATION_SECRET must be at least 32 characters when set",
      });
    }
  });

function parseServerEnv() {
  const result = serverEnvSchema.safeParse({
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    PENDING_CONFIRMATION_SECRET: process.env.PENDING_CONFIRMATION_SECRET,
  });

  if (!result.success) {
    const formatted = result.error.format();
    throw new Error(
      `Missing or invalid server environment variables:\n${JSON.stringify(formatted, null, 2)}`
    );
  }

  const pending = result.data.PENDING_CONFIRMATION_SECRET?.trim();
  return {
    SUPABASE_SERVICE_ROLE_KEY: result.data.SUPABASE_SERVICE_ROLE_KEY,
    PENDING_CONFIRMATION_SECRET:
      pending && pending.length >= 32 ? pending : undefined,
  };
}

export const serverEnv = parseServerEnv();
export { isProductionRuntime };
