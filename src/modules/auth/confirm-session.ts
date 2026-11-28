import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { type NextRequest, NextResponse } from "next/server";
import type { Database } from "@/lib/db/types";
import { env } from "@/lib/env";

type SessionCookie = {
  name: string;
  value: string;
  options?: CookieOptions;
};

/**
 * Route-handler Supabase client. Session cookies are written onto the
 * NextResponse that this request returns, including redirects.
 */
export function createConfirmSessionClient(
  request: NextRequest,
  response: NextResponse
) {
  return createServerClient<Database>(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet: SessionCookie[], headers: Record<string, string>) {
          for (const cookie of cookiesToSet) {
            response.cookies.set(cookie.name, cookie.value, cookie.options);
          }
          for (const [key, value] of Object.entries(headers)) {
            response.headers.set(key, value);
          }
        },
      },
    }
  );
}
