# ZEUS production recovery — Phase 2

Date: 28 November 2026, 1:27 PM (Asia/Riyadh)

The first administrator was created on `zeus-production` by Supabase's invitation flow. The signup trigger created one profile, one organization, and one owner membership. No password was created or stored. Vercel was not changed.

---

## Target

| Item | Value |
| --- | --- |
| Project | `zeus-production` |
| Project reference | `ztqbrbbytxwwixyhgxqn` |
| Supabase organization | `vdeib` (`kpqtgewkthmicbyyzejg`) |
| Region | `ap-south-1` |
| Status checked before the invite | `ACTIVE_HEALTHY` |
| Repository | `devdeib/Ai-Engine` `main` |

---

## Checks before the account was created

The live `handle_new_user` function matches the foundation migration. It is security definer. On insert into `auth.users` it reads `raw_user_meta_data->>'full_name'`, falls back to the email local-part, inserts `profiles.display_name`, inserts `{display}'s Organization`, and inserts an `organization_members` row with role `owner`.

`on_auth_user_created` is `AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION handle_new_user()`.

The application login path is `signInWithPassword` in `src/modules/auth/actions.ts`. There is no password-reset or invite-acceptance page. Public signup in the app is off unless `ALLOW_PUBLIC_SIGNUP=true`. That variable was not set, and `/sign-up` redirects to `/login` when it is unset. The signup action, when enabled, stores the person's name in user metadata as `full_name`. That is the field the trigger reads.

`auth.users` had 0 rows before the invite.

GoTrue's public settings on this project, read and not changed:

| Setting | Value |
| --- | --- |
| `disable_signup` | `false` (Supabase project default) |
| `mailer_autoconfirm` | `false` |
| `external.email` | `true` |

The application signup gate was not turned on. The GoTrue signup switch was left at its default.

---

## How the account was created

Supabase Auth `POST /auth/v1/invite` was called with the service role on this project only. The body was the administrator email and metadata `full_name`. No password was sent. The response did not include an action link. Supabase recorded that it sent the confirmation email.

| Field | Result |
| --- | --- |
| Email | `adeibbismar@gmail.com` |
| Full name metadata | `Mouhamad Adeib Bismar` |
| Auth user id | `914aa3c7-bc4c-4f92-a47e-c76d4393716c` |
| Created | 28 Nov 2026, 1:27 PM (Asia/Riyadh) |
| Invited | Yes |
| Confirmation email recorded | Yes |
| Email confirmed | No |
| Password set | No |
| Signed in | No |

---

## Records created by the trigger

| Check | Result |
| --- | --- |
| Auth users | 1 |
| Profiles | 1, display name `Mouhamad Adeib Bismar`, id matches the auth user |
| Organizations | 1 |
| Organization id | `ab4ddb6d-c626-4bef-9664-30b71a3cca2f` |
| Organization name | `Mouhamad Adeib Bismar's Organization` |
| Slug | `mouhamad-adeib-bismar` |
| Memberships | 1 |
| Role | `owner` |
| Leads, conversations, messages | 0 |

No extra user, profile, organization, or membership was created.

---

## Authentication

The application can sign this person in only with email and password. This account has no password yet, and `last_sign_in_at` is empty, so that login cannot succeed until the invitation is finished.

The invitation email was sent to `adeibbismar@gmail.com`. Opening it is the password setup Supabase provided. This phase did not invent a password, did not store one, and did not submit a login.

---

## What was not changed

- Migrations and application code were not modified.
- Vercel settings were not changed, and Production was not deployed.
- Channel providers were not configured.
- `ALLOW_PUBLIC_SIGNUP` was not set.
- GoTrue `disable_signup` was not changed.
- The academic repository was not accessed.
- No other Supabase project was modified.
- No secret is included in this document.

---

## Blocker before Vercel

Do not point production at this project until the administrator has a password. After the invitation email is accepted, password login can be tested. Vercel environment variables are a separate step and were not changed here.

The Auth API still has `disable_signup` set to `false`. The ZEUS app will not show signup unless `ALLOW_PUBLIC_SIGNUP=true`. A direct call to this project's Auth signup endpoint is not blocked by that application flag. Leave that Auth switch as-is until you decide to change it.
