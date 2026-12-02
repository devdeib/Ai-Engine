# Signup confirmation resend

## Cookie binding

- Cookie: `zeus_pending_confirmation` (HttpOnly, Secure in production, SameSite=Lax)
- Set on confirmation-required signup, already-registered signup redirect, and unconfirmed sign-in
- Resend uses the verified cookie email only; client-submitted emails are ignored
- Production requires `PENDING_CONFIRMATION_SECRET` (min 32 chars). Detected via `VERCEL_ENV=production` when present; otherwise `NODE_ENV=production`. Vercel Preview (`VERCEL_ENV=preview`) is not treated as production. There is no production fallback to `SUPABASE_SERVICE_ROLE_KEY`.

## Rate limiting

Application limits (atomic Postgres RPCs, service_role only):

- 60s cooldown between successful claims
- Max 3 claims / 15 minutes per email hash
- Max 5 claims / 60 minutes per email hash
- Global cap on new distinct hashes (120 / 15 minutes)
- Stale rows pruned when older than 2 days

`claim_signup_resend_attempt` / `release_signup_resend_attempt` are **not** executable by `anon` or `authenticated`. The Next.js server calls them via the admin client after cookie binding. Supabase Auth `resend` still uses the anon SSR client.

## Attempt accounting

1. Claim an attempt (counts against limits) before calling Auth. The claim returns a unique `attempt_id`.
2. If Auth returns any completed response (success, anti-enumeration error, provider rate limit), the attempt stays consumed.
3. If the request fails unexpectedly after a successful claim (transport/runtime throw), release **only** that `attempt_id`.

Releasing by ID prevents a delayed failure of request A from removing a newer reservation created by request B after the cooldown.

This preserves concurrency safety: two parallel requests cannot both skip the cooldown by racing Auth first.
