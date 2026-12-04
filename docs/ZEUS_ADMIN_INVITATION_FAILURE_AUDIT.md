# ZEUS administrator invitation failure audit

Date: 28 November 2026 (Asia/Riyadh)

Read-only. No invitation was resent. No Auth user was created. Site URL, redirect URLs, email templates, application code, Vercel, and Auth security settings were not changed.

## Root cause

Two separate facts caused the page the administrator saw.

1. The new project's Auth **Site URL is `http://localhost:3000`**, and its **allowed redirect list is empty**. GoTrue sends the browser there after it handles an invite link. That is why the address bar is `http://localhost:3000/#error=...` and not `https://ai-engine-ecru.vercel.app`.

2. The one-time invite token was **already consumed** at 1:27:29 PM (Asia/Riyadh), 21 seconds after the invite was sent at 1:27:08 PM. The confirmation token is now empty, `email_confirmed_at` is set, and the later click returned `otp_expired`. That is not the normal one-hour expiry. Mail-security prefetch of `{{ .ConfirmationURL }}` is the usual way a link is spent before the recipient opens it. A second click by the same person would do the same thing. This audit cannot see which client made the 1:27:29 request.

The production ZEUS deployment did not handle this link. Verification happens on `ztqbrbbytxwwixyhgxqn` before the redirect, and the redirect target is localhost.

## Redirect configuration

Read from the hosted project with `supabase config diff` against `ztqbrbbytxwwixyhgxqn`. This command does not write config.

| Setting | Hosted project | `supabase/config.toml` on `main` |
| --- | --- | --- |
| Site URL | `http://localhost:3000` | `http://127.0.0.1:3000` |
| Additional redirect URLs | empty | `http://localhost:3000` |

`config.toml` was not pushed to the hosted project. The hosted Site URL is the new-project default, not the value in git.

The invite request did not pass its own redirect URL, so GoTrue used the Site URL.

The config diff does not include the invite email body. The default Supabase invite template links `{{ .ConfirmationURL }}`. That URL is the project's `/auth/v1/verify` endpoint with `redirect_to` set to the Site URL. `{{ .SiteURL }}` is `http://localhost:3000`. `{{ .RedirectTo }}` was not overridden. The browser URL the administrator reported matches that Site URL exactly.

## What the database shows for this user

User `914aa3c7-bc4c-4f92-a47e-c76d4393716c`, email `adeibbismar@gmail.com`. No token values were read.

| Field | Value |
| --- | --- |
| Invited | 28 Nov 2026, 1:27:08 PM (Asia/Riyadh) |
| Email confirmed | 28 Nov 2026, 1:27:29 PM |
| `auth.users.last_sign_in_at` | 28 Nov 2026, 1:27:29 PM, 6 ms after confirmation |
| Confirmation token | empty |
| Recovery token | empty |
| `confirmation_sent_at` | cleared |
| Password hash present | yes, bcrypt-shaped, 60 characters, written in that same update |
| Password plaintext | not known, not stored by this audit |

The profile, the one organization `Mouhamad Adeib Bismar's Organization`, and the owner membership are unchanged.

`last_sign_in_at` here is GoTrue recording the verify request. It is not a sign-in through the ZEUS login form. The form only accepts email and password, and this app never received a session.

## Application callback behavior

There is no `/auth/callback`, `/auth/confirm`, or set-password route.

`src/lib/supabase/client.ts` creates a browser client and is not imported anywhere. Login uses the server action `signInWithPassword` only. Nothing calls `exchangeCodeForSession`, `verifyOtp`, or `updateUser`.

`src/proxy.ts` refreshes the cookie session and redirects `/dashboard` and `/login`. It never sees a URL hash. The error in `#error=access_denied&error_code=otp_expired` stays in the browser. A successful implicit session in the hash would also stay in the browser. The server would still treat the visitor as logged out.

`@supabase/ssr` is not given a custom `flowType`. That does not matter for this failure: the verify endpoint redirected to localhost before any ZEUS page ran.

## Production cannot finish this invitation

The last Production deployment is still commit `e1a282b` from 21 Sep 2026, 3:45 PM (Asia/Riyadh). Vercel environment variables were not changed in this recovery. Production still uses the previous Supabase project, not `ztqbrbbytxwwixyhgxqn`.

Even after the Site URL is corrected, the current production build cannot:

- verify a token issued by the new project
- read an invite hash or `token_hash`
- collect a new password

A new email sent before those gaps are closed will fail the same way, or will open an app that is still attached to the old project.

## Required changes

Do not resend an invitation until the steps below are approved and finished.

1. Add one authenticated-setup page, for example `/auth/confirm`. It should read `token_hash` and `type` from the query string, call `verifyOtp` on the server, and then let the administrator set a password with `updateUser`. It must not rely on the email client opening `/auth/v1/verify` directly.

2. Point the invite and recovery templates at that page with `{{ .TokenHash }}` and `type=invite` or `type=recovery`, instead of `{{ .ConfirmationURL }}`. A prefetch of the app URL does not spend the token. A prefetch of `/auth/v1/verify` does.

3. Set the hosted Site URL to `https://ai-engine-ecru.vercel.app`. Allow that origin, including the confirm path. Keep a localhost redirect only if local development still needs it.

4. Put the new project URL and anon key in Vercel Production and deploy the confirm page. Until that deploy is live, the confirm page is not on the origin the email will open, and the running app still talks to the old project.

5. After that deploy, send a **recovery** email for the existing user. Do not create a second user. This user is already confirmed, the invite token is already spent, and the password string is not known. Recovery is the flow that can set a password they choose.

6. They then sign in at `/login` with that password.

Public signup was not enabled. GoTrue `disable_signup` is still the project default, `false`. Leave it until a separate decision.

## Sequence

1. Approve the confirm page and the template change.
2. Approve the Site URL and redirect list.
3. Approve the Vercel Production variable change and deploy.
4. Only then send the recovery email.
5. Confirm password login against `ztqbrbbytxwwixyhgxqn`.

Stopping here.
