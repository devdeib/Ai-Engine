# ZEUS administrator authentication recovery

Date: 28 November 2026 (Asia/Riyadh)

Phase 3 adds the confirmation route and password setup page. Hosted Supabase settings, email templates, and Vercel were not changed. No email was sent. The existing administrator, profile, organization, and owner membership were not modified.

## Flow

1. The email link opens `GET /auth/confirm?token_hash=...&type=invite` or `type=recovery`.
2. The route accepts only `invite` and `recovery`. Any other type, a missing hash, or an over-long hash is rejected before Auth is called.
3. `verifyOtp({ token_hash, type })` runs on the server Supabase client. That client writes the session through the existing SSR cookie adapter (`httpOnly` cookies).
4. Success redirects to `/auth/set-password` with the token removed from the URL.
5. The password page requires that session. `updateUser({ password })` stores the password the person types. Success redirects to `/dashboard`.
6. Failure redirects to `/auth/confirm/error?reason=expired|invalid|missing|unsupported`. The token hash is not copied into that URL and is not logged.
7. `/dashboard` still redirects anonymous visitors to `/login`. Existing email and password login is unchanged. Public signup stays off unless `ALLOW_PUBLIC_SIGNUP=true`.

## Files

| Path | Role |
| --- | --- |
| `src/app/(auth)/auth/confirm/route.ts` | Verify the email link and set the session cookie |
| `src/app/(auth)/auth/confirm/error/page.tsx` | Expired, invalid, missing, and unsupported messages |
| `src/app/(auth)/auth/set-password/page.tsx` | Password form, only with a session |
| `src/components/auth/set-password-form.tsx` | Password and confirmation fields |
| `src/modules/auth/confirm-link.ts` | Query parsing and `verifyOtp` |
| `src/modules/auth/set-password.ts` | Password validation and `updateUser` |

## Security decisions

- The one-time token is verified only after the person opens `/auth/confirm`. The email must not point at `/auth/v1/verify`, because a mail scanner can spend that link.
- Allowed types are `invite` and `recovery` only.
- Passwords must be 8 to 72 characters and the two fields must match. The password is not logged. Auth error text is not shown back to the browser.
- Dashboard access still depends on a session cookie. A spent or invalid link does not create one.

## Proposed email templates

Do not apply these until Phase 4. They assume the Site URL is `https://ai-engine-ecru.vercel.app`.

Invite:

```html
<h2>You have been invited</h2>
<p>Follow this link to accept the invite and choose a password.</p>
<p><a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=invite">Accept the invite</a></p>
```

Recovery:

```html
<h2>Reset your password</h2>
<p>Follow this link to choose a new password.</p>
<p><a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery">Set a new password</a></p>
```

`{{ .ConfirmationURL }}` is intentionally unused.

## Verification

Auth tests: 27 passed, covering invitation, recovery, expired, invalid, missing hash, unsupported type, password update success and failure, SSR cookie writes, anonymous dashboard denial, and existing login.

`npx tsc --noEmit` passed.

ESLint passed on the files in this change.

`npm run lint` (`next lint`) exits immediately with `Invalid project directory provided, no such directory: .../lint`. That script already does not match Next.js 16.3.1. It was not changed.

`next build` succeeded. The output includes `/auth/confirm`, `/auth/confirm/error`, and `/auth/set-password`. The build used placeholder public env values in the shell, not the production keys.

Full Vitest: 2293 passed, 8 failed. All 8 are in `src/modules/ai/recommendation/appointment-request.test.ts`. The fixture `expires_at` is `2026-09-23T10:00:00.000Z`, which is now in the past, so a pending action is treated as expired. Those tests were not part of this change.

## Still waiting for approval

1. Set the hosted Site URL to `https://ai-engine-ecru.vercel.app` and allow that origin, including `/auth/confirm`.
2. Replace the hosted Invite and Recovery templates with the HTML above.
3. Set Vercel Production `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` to project `ztqbrbbytxwwixyhgxqn`, then deploy.
4. Send a recovery email to `adeibbismar@gmail.com`. Do not create another user.
5. Confirm password login on the new project.

None of those steps were done in this phase.
