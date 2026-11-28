import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { logger } from "@/lib/logger";
import {
  confirmAuthLink,
  confirmErrorPath,
  parseConfirmQuery,
  type ConfirmFailureReason,
} from "@/modules/auth/confirm-link";

export const dynamic = "force-dynamic";

function failureRedirect(request: NextRequest, reason: ConfirmFailureReason) {
  const destination = new URL(confirmErrorPath(reason), request.url);
  return NextResponse.redirect(destination);
}

/**
 * GET /auth/confirm?token_hash&type
 * Email clients open this URL. Verification runs here so the one-time
 * token is not spent by prefetching /auth/v1/verify, and the SSR client
 * can store the session cookie.
 */
export async function GET(request: NextRequest) {
  const parsed = parseConfirmQuery(request.nextUrl.searchParams);
  if (!parsed.ok) {
    return failureRedirect(request, parsed.reason);
  }

  const supabase = await createClient();
  const result = await confirmAuthLink(supabase, {
    tokenHash: parsed.tokenHash,
    type: parsed.type,
  });

  if (!result.ok) {
    logger.warn("Auth confirmation failed", { reason: result.reason });
    return failureRedirect(request, result.reason);
  }

  return NextResponse.redirect(new URL("/auth/set-password", request.url));
}
