/**
 * Next.js Middleware
 *
 * Responsibilities:
 * 1. Refresh the Supabase session on every request (keeps JWT from expiring).
 * 2. Protect dashboard and /admin routes — redirect unauthenticated users to /login.
 * 3. Redirect authenticated users away from auth pages to /dashboard.
 *
 * The organization context is NOT resolved here — it is resolved lazily
 * in each server component / API route via getOrganizationContext().
 * Middleware must be fast; database queries belong in route handlers.
 */

import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import type { Database } from "@/lib/db/types";
import { isEmailConfirmed } from "@/modules/auth/email-confirmation";

const PROTECTED_PREFIX = "/dashboard";
const ADMIN_PREFIX = "/admin";
const AUTH_PATHS = ["/login", "/sign-up"];

function requiresConfirmedSession(pathname: string): boolean {
  return (
    pathname.startsWith(PROTECTED_PREFIX) ||
    pathname === ADMIN_PREFIX ||
    pathname.startsWith(`${ADMIN_PREFIX}/`)
  );
}

export async function proxy(request: NextRequest) {
  let response = NextResponse.next({
    request,
  });

  const supabase = createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  // Refresh the session — this is the primary purpose of the middleware.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { pathname } = request.nextUrl;
  const confirmed = isEmailConfirmed(user);

  // Redirect unauthenticated users trying to access protected routes.
  // /admin uses the same session gate. Platform-admin membership is checked
  // in the page, not here, so the first allowlisted user can open bootstrap.
  if (requiresConfirmedSession(pathname) && !user) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("redirect", pathname);
    return NextResponse.redirect(loginUrl);
  }

  // Unverified sessions must not enter the tenant dashboard or admin pages.
  if (requiresConfirmedSession(pathname) && user && !confirmed) {
    return NextResponse.redirect(new URL("/auth/check-email", request.url));
  }

  // Redirect authenticated, verified users away from auth pages.
  if (AUTH_PATHS.some((p) => pathname === p) && user && confirmed) {
    return NextResponse.redirect(new URL("/dashboard", request.url));
  }

  return response;
}

export const config = {
  matcher: [
    /*
     * Match all request paths EXCEPT:
     * - _next/static (static files)
     * - _next/image (image optimization)
     * - favicon.ico
     * - public folder assets
     * - api routes (they handle their own auth)
     */
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
