# ZEUS production recovery — Phase 1B

Date: 28 November 2026, 1:16 PM (Asia/Riyadh)

The commercial repository is linked to the new Supabase project, and all 25 migrations from `main` are applied. No administrator was created. Vercel was not changed. No deployment was started. No existing Supabase project was modified. Public signup was not enabled. Channel providers were not configured.

---

## Project and repository

| Item | Value |
| --- | --- |
| Repository | `devdeib/Ai-Engine` |
| Remote | `https://github.com/devdeib/Ai-Engine` |
| Source branch | `main` |
| Migration files compared with | `origin/main` (no difference under `supabase/migrations`) |
| Organization | `vdeib` (`kpqtgewkthmicbyyzejg`) |
| Project name | `zeus-production` |
| Project reference | `ztqbrbbytxwwixyhgxqn` |
| Region | `ap-south-1` |
| Status after migration | `ACTIVE_HEALTHY` |
| Linked ref file | `supabase/.temp/project-ref` = `ztqbrbbytxwwixyhgxqn` (gitignored) |
| Postgres reported by the CLI link | `17.12.0.002` |

`supabase link --project-ref ztqbrbbytxwwixyhgxqn` finished successfully. It did not change any tracked file.

Before apply, `supabase migration list --linked` showed all 25 local versions and an empty remote column. `organizations`, `profiles`, and `leads` are still empty after apply (`0` rows).

---

## CLI note

Supabase CLI 3.4.0 cannot run database commands in this repository. It returns:

`DbConfigLoadError: inbucket in supabase/config.toml is no longer supported. Use local_smtp instead.`

The committed `supabase/config.toml` still has the `[inbucket]` section used by CLI versions before v2.108.0. CLI v2.122.1, the current v2 stable release, reads that file. Migrations were applied with:

`npx supabase@2.122.1 db push --linked --project-ref ztqbrbbytxwwixyhgxqn`

`db reset` was not used. `seed.sql` was not included. No migration file was edited. `config.toml` was not edited. A later `db push` with CLI v3 will fail until `[inbucket]` is renamed to `[local_smtp]`. That rename was not done in this phase.

---

## Migrations

Discovered on `main`, in filename order, and applied in that order:

| # | Version | File |
| --- | --- | --- |
| 1 | `20260819000001` | `foundation.sql` |
| 2 | `20260819000002` | `fix_organization_members_rls.sql` |
| 3 | `20260819000003` | `leads.sql` |
| 4 | `20260820000001` | `lead_activities.sql` |
| 5 | `20260820000002` | `conversations.sql` |
| 6 | `20260820000003` | `lead_follow_ups.sql` |
| 7 | `20260820000004` | `appointments.sql` |
| 8 | `20260820000005` | `lead_activity_types.sql` |
| 9 | `20260820000006` | `ai_message_authorship.sql` |
| 10 | `20260822000001` | `ai_execution_jobs.sql` |
| 11 | `20260822000002` | `ai_tool_actions.sql` |
| 12 | `20260822000003` | `ai_sales_analyses.sql` |
| 13 | `20260822000004` | `ai_sales_recommendations.sql` |
| 14 | `20260827000001` | `channel_enums.sql` |
| 15 | `20260827000002` | `channel_substrate.sql` |
| 16 | `20260827000003` | `channel_reliability.sql` |
| 17 | `20260827000004` | `external_channel_generalization.sql` |
| 18 | `20260827000005` | `whatsapp_channel.sql` |
| 19 | `20260827000006` | `email_channel.sql` |
| 20 | `20260828000001` | `sms_channel.sql` |
| 21 | `20260830000001` | `channel_account_lifecycle_rls.sql` |
| 22 | `20260830000002` | `channel_identity_attach.sql` |
| 23 | `20260831000001` | `organization_sales_profiles.sql` |
| 24 | `20260909000001` | `telegram_channel.sql` |
| 25 | `20260912000001` | `lead_qualification_facts.sql` |

`supabase_migrations.schema_migrations` contains these 25 versions, from `20260819000001` through `20260912000001`. A second `migration list` shows local and remote versions matched for every file. None failed.

---

## Schema verification

Queried on `zeus-production` after the push.

### Tables

All 19 application tables exist in `public`, and row-level security is enabled on every one:

`ai_execution_jobs`, `ai_sales_analyses`, `ai_sales_recommendations`, `ai_tool_actions`, `appointments`, `channel_account_secrets`, `channel_accounts`, `channel_delivery_jobs`, `channel_identities`, `channel_message_refs`, `conversations`, `lead_activities`, `lead_follow_ups`, `leads`, `messages`, `organization_members`, `organization_sales_profiles`, `organizations`, `profiles`.

There are 65 foreign keys and 71 indexes in `public`. Those counts include primary-key indexes.

### Functions

All 18 expected `public` functions are present:

`attach_channel_identity_lead`, `auth_user_role_in_org`, `claim_ai_execution_jobs`, `claim_channel_delivery_jobs`, `enforce_ai_sales_analysis_scope`, `enforce_ai_sales_recommendation_reason_codes`, `enforce_ai_sales_recommendation_scope`, `enforce_ai_tool_action_scope`, `enforce_appointment_lead_same_org`, `enforce_channel_identity_lead_same_org`, `enforce_conversation_channel_scope`, `enforce_conversation_lead_same_org`, `enforce_follow_up_lead_same_org`, `get_org_role`, `handle_new_user`, `handle_updated_at`, `is_org_member`, `persist_channel_inbound`.

`handle_new_user` and `auth_user_role_in_org` are security definer. `persist_channel_inbound` and `attach_channel_identity_lead` are security invoker, matching the migration files.

### Triggers

`on_auth_user_created` is installed on `auth.users`.

The other non-internal triggers are the `updated_at` and same-organization or scope triggers from the migrations, including `handle_new_user`'s companion trigger and `ai_sales_recommendations_reason_codes`.

### RLS

49 policies are present. They match the policies the application expects, including:

- Members can read and write leads; only owners and admins can delete leads.
- Channel-account insert and update are limited to owners and admins.
- `channel_account_secrets` has row-level security enabled and zero policies, so authenticated users cannot read secrets.
- `channel_message_refs` is select-only for members.
- `profiles` is limited to the signed-in user's own row.
- Organizations can be selected by members and updated by owners and admins. Inserts happen through `handle_new_user`, which has no member insert policy.

---

## What was not changed

- No Vercel environment variable was changed.
- Production was not deployed.
- `ALLOW_PUBLIC_SIGNUP` was not set.
- Auth URL settings in the Supabase dashboard were not changed.
- No administrator user was created.
- Channel providers were not configured.
- `prime`, `la-dolce-casa`, and `tiqit` were not modified. `prime` and `tiqit` remain inactive. `la-dolce-casa` remains active and healthy.
- The academic repository was not accessed.
- No secret was committed. The database password remains only in this environment and is not in this document.

---

## Warnings

- CLI v3 cannot load this repo's `config.toml` until `[inbucket]` is renamed to `[local_smtp]`. The keys inside the section stay the same. That edit is local-development config only. It was left unchanged so this phase would not alter tracked files.
- The hosted database is Postgres 17.12. `config.toml` still says major version 15 for local development. The migrations applied cleanly on 17.
- Old production rows were not restored. The new database has the schema only.
- Signup still creates an organization through `on_auth_user_created`. Do not turn on public signup when creating the first administrator.

---

## Next step: administrator creation

Do this only after approval. Do not connect Vercel in the same step unless that is separately approved.

1. In the Supabase dashboard for `ztqbrbbytxwwixyhgxqn`, open Authentication → Users → Add user.
2. Use the operator email and a new password stored outside the repository.
3. Turn on Auto Confirm so password login works immediately.
4. Set user metadata to `{ "full_name": "The Name You Want" }`.
5. Saving inserts `auth.users` and runs `handle_new_user`. That creates `profiles`, one `organizations` row named `{display}'s Organization`, and an `organization_members` row with role `owner`.
6. Confirm those three rows exist before any Vercel change.
7. Leave public signup disabled. There is still no invite flow. Do not create extra users until that is an explicit decision.

Suggested checks after the user exists:

```sql
SELECT id, display_name FROM public.profiles;
SELECT id, name, slug FROM public.organizations;
SELECT organization_id, user_id, role FROM public.organization_members;
```

Expected: one profile, one organization, and one membership with role `owner`.
