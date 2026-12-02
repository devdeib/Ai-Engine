/**
 * Signed HttpOnly cookie binding the original signup email to /auth/check-email.
 * The resend action must read this cookie — never trust a client-submitted email.
 */
import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { isProductionRuntime } from "@/lib/env.runtime";
import { serverEnv } from "@/lib/env.server";

export const PENDING_CONFIRMATION_COOKIE = "zeus_pending_confirmation";
export const PENDING_CONFIRMATION_MAX_AGE_SECONDS = 60 * 60 * 24; // 24h

const COOKIE_VERSION = "v1";

/**
 * Production requires PENDING_CONFIRMATION_SECRET (validated in env.server).
 * Non-production may use a dedicated local-only fallback — never the
 * Supabase service-role key.
 */
export function getPendingConfirmationSigningSecret(): string {
  const explicit = serverEnv.PENDING_CONFIRMATION_SECRET;
  if (explicit) {
    return explicit;
  }
  if (isProductionRuntime()) {
    throw new Error(
      "PENDING_CONFIRMATION_SECRET is required in production"
    );
  }
  return createHmac("sha256", "zeus-pending-confirmation-local-dev-only")
    .update("local-dev-cookie-mac")
    .digest("hex");
}

function base64UrlEncode(value: string): string {
  return Buffer.from(value, "utf8").toString("base64url");
}

function base64UrlDecode(value: string): string {
  return Buffer.from(value, "base64url").toString("utf8");
}

function signPayload(payload: string): string {
  return createHmac("sha256", getPendingConfirmationSigningSecret())
    .update(payload)
    .digest("base64url");
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

export function normalizePendingConfirmationEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function createPendingConfirmationCookieValue(
  email: string,
  nowMs: number = Date.now()
): string {
  const normalized = normalizePendingConfirmationEmail(email);
  const exp = Math.floor(nowMs / 1000) + PENDING_CONFIRMATION_MAX_AGE_SECONDS;
  const body = base64UrlEncode(JSON.stringify({ e: normalized, exp }));
  const payload = `${COOKIE_VERSION}.${body}`;
  return `${payload}.${signPayload(payload)}`;
}

export function parsePendingConfirmationCookieValue(
  value: string | undefined | null,
  nowMs: number = Date.now()
): { email: string } | null {
  if (!value) return null;
  const parts = value.split(".");
  if (parts.length !== 3) return null;
  const [version, body, signature] = parts;
  if (version !== COOKIE_VERSION || !body || !signature) return null;

  const payload = `${version}.${body}`;
  const expected = signPayload(payload);
  if (!safeEqual(signature, expected)) return null;

  try {
    const parsed = JSON.parse(base64UrlDecode(body)) as {
      e?: unknown;
      exp?: unknown;
    };
    if (typeof parsed.e !== "string" || typeof parsed.exp !== "number") {
      return null;
    }
    if (parsed.exp * 1000 <= nowMs) return null;
    const email = normalizePendingConfirmationEmail(parsed.e);
    if (!email.includes("@")) return null;
    return { email };
  } catch {
    return null;
  }
}

export async function setPendingConfirmationEmailCookie(
  email: string
): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set({
    name: PENDING_CONFIRMATION_COOKIE,
    value: createPendingConfirmationCookieValue(email),
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: PENDING_CONFIRMATION_MAX_AGE_SECONDS,
  });
}

export async function readPendingConfirmationEmail(): Promise<string | null> {
  const cookieStore = await cookies();
  const raw = cookieStore.get(PENDING_CONFIRMATION_COOKIE)?.value;
  return parsePendingConfirmationCookieValue(raw)?.email ?? null;
}

export async function clearPendingConfirmationEmailCookie(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set({
    name: PENDING_CONFIRMATION_COOKIE,
    value: "",
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}
