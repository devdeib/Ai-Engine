import { NextResponse, type NextRequest } from "next/server";
import { logger } from "@/lib/logger";
import {
  confirmAuthLink,
  confirmErrorPath,
  confirmSuccessPath,
  parseConfirmQuery,
  type ConfirmFailureReason,
} from "@/modules/auth/confirm-link";
import { createConfirmSessionClient } from "@/modules/auth/confirm-session";

export const dynamic = "force-dynamic";

function failureRedirect(request: NextRequest, reason: ConfirmFailureReason) {
  const destination = new URL(confirmErrorPath(reason), request.url);
  return NextResponse.redirect(destination);
}

/**
 * GET /auth/confirm?token_hash&type
 * Email clients open this URL. Verification runs here so the one-time
 * token is not spent by prefetching /auth/v1/verify. Session cookies are
 * attached to the redirect response.
 *
 * Supported types: invite, recovery → /auth/set-password
 *                  signup, email → /dashboard
 */
export async function GET(request: NextRequest) {
  const parsed = parseConfirmQuery(request.nextUrl.searchParams);
  if (!parsed.ok) {
    return failureRedirect(request, parsed.reason);
  }

  const success = NextResponse.redirect(
    new URL(confirmSuccessPath(parsed.type), request.url)
  );
  const supabase = createConfirmSessionClient(request, success);
  const result = await confirmAuthLink(supabase, {
    tokenHash: parsed.tokenHash,
    type: parsed.type,
  });

  if (!result.ok) {
    logger.warn("Auth confirmation failed", { reason: result.reason });
    return failureRedirect(request, result.reason);
  }

  return success;
}
