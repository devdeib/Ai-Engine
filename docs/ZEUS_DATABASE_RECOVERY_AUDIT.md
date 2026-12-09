# ZEUS production database recovery audit

Audit date: 28 November 2026 (Asia/Riyadh)

Scope: commercial product in `devdeib/Ai-Engine`, branch `main` at the time of this audit. This document is a read-only finding plus a setup plan. No Supabase project was created, no SQL was executed, no application code was changed, and no Vercel environment or deployment was touched.

The lost project ref recorded in the repository is `xksqqpjrwadgkekfyusn`. Migrations do not contain that project's rows. Creating a new project rebuilds an empty schema. It does not restore users, organizations, leads, messages, channel secrets, or AI history.

---

## 1. Executive summary

The commercial ZEUS application is a Next.js 16 App Router product (`vg-ai-sales-engine`) deployed at `https://ai-engine-ecru.vercel.app`. PostgreSQL, Auth, and tenant isolation all live in Supabase. The application never opens a raw Postgres connection. It uses the Supabase JS client with the public URL, the anon key, and, on the server only, the service-role key.

The 25 SQL files in `supabase/migrations/` are sufficient to recreate the schema the current application code expects, on an empty Supabase project, applied in filename order. They are not sufficient to recreate production data, channel credentials, the OpenAI key, or the external one-minute drain scheduler.

`supabase/seed.sql` inserts nothing. Do not run it against the new project.

`supabase/config.toml` is a local-development file. It is not the hosted project definition. It has no `project_id`. Local auth in that file turns email confirmations off and points the site URL at `http://127.0.0.1:3000`. Production Auth settings must be entered in the new project's dashboard.

Documentation is behind the code. `ARCHITECTURE.md` and the numbered sections of `PROJECT_STATUS.md` still describe an empty, proposed system. The implemented product has leads, conversations, follow-ups, appointments, AI jobs, analyses, recommendations, sales profiles, qualification facts, and WhatsApp, email, SMS, and Telegram channels. Properties, analytics, billing, invites, and file storage are not implemented.

After you approve this plan, the first action is yours: create a new empty Supabase project and apply these migrations. Only then should the Vercel Production variables be replaced and a new deployment started. That work is not part of this audit.

---

## 2. Repository architecture findings

### What is actually running

| Item | Finding |
| --- | --- |
| Package name | `vg-ai-sales-engine` `0.1.0` |
| Framework | Next.js `^16.3.1`, React 19, TypeScript strict, Zod 4 |
| App location | `src/app/` (App Router). Not the root `app/` path drawn in `ARCHITECTURE.md`. |
| Data access | `@supabase/supabase-js` `^2.112.3` and `@supabase/ssr` `^0.12.4` |
| Auth | Email and password through Supabase Auth. No OAuth, magic link, phone, or invite flow in code. |
| Session | HTTP-only cookies via `@supabase/ssr`. Refresh runs in `src/proxy.ts`. There is no `middleware.ts`. |
| Tenancy | One organization per signup, created by a trigger on `auth.users`. Membership roles: `owner`, `admin`, `agent`. |
| API | REST under `/api/v1/`. Success shape `{ data, meta? }`. Errors go through `src/lib/api/response.ts`. |
| Background work | In-process `after()` plus `GET`/`POST /api/v1/internal/ai-jobs/drain`, authorized by `CRON_SECRET`. No queue product. No `vercel.json` cron. |
| Deployment | Vercel. Production origin expected in `NEXT_PUBLIC_APP_URL`. Current public host: `https://ai-engine-ecru.vercel.app`. |
| Tests | Vitest, mocked Supabase. No test in this audit was run against a live database. |

### Clients

| File | Key | RLS |
| --- | --- | --- |
| `src/lib/supabase/client.ts` | Anon. Browser. | Enforced |
| `src/lib/supabase/server.ts` | Anon. Cookie session. Server Components, actions, routes. | Enforced |
| `src/lib/supabase/admin.ts` | Service role. `server-only`. | Bypassed |
| `src/lib/supabase/client-override.ts` | Test and worker override so cron and webhooks can run as the service role inside modules that normally call `createClient()`. | Depends on the override |

Public env is validated in `src/lib/env.ts`. The only secret validated at import time is `SUPABASE_SERVICE_ROLE_KEY` in `src/lib/env.server.ts`. Other secrets are read directly from `process.env` where they are used.

### Session and authorization

`src/proxy.ts` calls `supabase.auth.getUser()` on non-static requests, writes refreshed cookies, sends anonymous users away from `/dashboard`, and sends signed-in users away from `/login` and `/sign-up`. It does not query the database and it does not resolve an organization.

API routes call `getAuthContext()` or `getOrgContext()` in `src/lib/api/auth.ts`. Organization id from the URL is accepted only after `requireOrgMembership()` confirms the session user is a member. Optional role checks use `owner` and `admin`. A second database layer is Row Level Security using `auth_user_role_in_org(organization_id)`.

The current organization for the UI is the cookie `zeus_organization_id` (`src/modules/organizations/current-organization.ts`). The cookie is set only after the server action confirms the user belongs to that organization.

### Signup behavior that the new project must respect

Public signup is off unless `ALLOW_PUBLIC_SIGNUP=true`. `/sign-up` redirects to `/login` when the flag is unset. `signUpAction` returns an error in that case.

When signup is enabled, `signUpAction` calls `supabase.auth.signUp` with `full_name` in user metadata and then redirects to `/dashboard`. It does not pass `emailRedirectTo`. Supabase uses the project's Site URL.

The database trigger `on_auth_user_created` runs on every insert into `auth.users`, including a user created in the dashboard. It inserts:

1. `profiles`
2. `organizations` named `{display}'s Organization`, with a unique slug derived from the display name
3. `organization_members` with role `owner`

There is no application screen that creates a second organization. There is no invitation API. Owners and admins can update the organization name in Settings. They cannot, in the current UI, create another tenant.

### Documentation that does not match the code

| Document | What it says | What the code does |
| --- | --- | --- |
| `ARCHITECTURE.md` | Version 0.1, "Proposed — not yet implemented", Next.js 14, root `app/`, properties module, invite API, Storage in the runtime diagram | Implemented Next.js 16 app under `src/app`. No properties module. No invitations. No Storage client. |
| `PROJECT_STATUS.md` | Numbered sections describe an empty directory. The header, dated 2026-08-28, stops at Phase 5.4B SMS. | Migrations and features continue through sales profiles (2026-08-31), Telegram (2026-09-09), and qualification facts (2026-09-12). |
| `AGENTS.md` | "Phase: Pre-initialization". Requires CSRF middleware and rate limiting before production. | Those controls are not implemented. Cookie sessions use Supabase SSR. Public webhook and drain routes use their own checks. |
| `src/lib/db/types.ts` header | Describes itself as generated from migrations | The file is maintained in git. It includes qualification facts. It does not list the RPC `attach_channel_identity_lead`. Call sites use a cast, so this is a type gap, not a missing table. |
| `supabase/config.toml` | Local API on port 54321, Postgres 15, confirmations off, site URL `http://127.0.0.1:3000` | Hosted production is a separate dashboard configuration. |

`GET /api/v1/health` returns `{ data: { status: "ok", version: "1.0.0-phase1" } }` without contacting Supabase. A green health check does not prove the database is connected.

---

## 3. Complete database migration inventory

All files live in `supabase/migrations/`. Lexical order is the dependency order. Each file's header names the previous migration it depends on, and that chain matches the filenames. No file creates an object before the migration that defines its dependency, provided they are applied in this order.

| Order | File | What it adds or changes |
| --- | --- | --- |
| 1 | `20260819000001_foundation.sql` | `organizations`, `profiles`, `organization_members`, `member_role`, `handle_updated_at`, `handle_new_user` trigger on `auth.users`, `is_org_member`, `get_org_role`, first RLS policies |
| 2 | `20260819000002_fix_organization_members_rls.sql` | `auth_user_role_in_org` security-definer helper. Replaces recursive organization and membership policies. Revokes broad execute on the helpers. |
| 3 | `20260819000003_leads.sql` | `leads`, `lead_source`, `lead_status`, member RLS, owner/admin delete |
| 4 | `20260820000001_lead_activities.sql` | `lead_activities`, `lead_activity_type`. Select and insert only. |
| 5 | `20260820000002_conversations.sql` | `conversations`, `messages`, channel/status/direction enums, same-org trigger, one open in-app conversation per lead |
| 6 | `20260820000003_lead_follow_ups.sql` | `lead_follow_ups` |
| 7 | `20260820000004_appointments.sql` | `appointments` |
| 8 | `20260820000005_lead_activity_types.sql` | Activity enum values `conversation`, `follow_up`, `appointment` |
| 9 | `20260820000006_ai_message_authorship.sql` | `message_author_type`, `messages.author_type`, `in_reply_to_message_id`, activity value `ai` |
| 10 | `20260822000001_ai_execution_jobs.sql` | `ai_execution_jobs`, `claim_ai_execution_jobs` |
| 11 | `20260822000002_ai_tool_actions.sql` | `ai_tool_actions`, idempotency keys on follow-ups and appointments |
| 12 | `20260822000003_ai_sales_analyses.sql` | `ai_sales_analyses` |
| 13 | `20260822000004_ai_sales_recommendations.sql` | `ai_sales_recommendations` and reason-code trigger |
| 14 | `20260827000001_channel_enums.sql` | `conversation_channel = test`, `message_author_type = customer` |
| 15 | `20260827000002_channel_substrate.sql` | Channel accounts, secrets, identities, message refs, delivery jobs, claim and scope functions |
| 16 | `20260827000003_channel_reliability.sql` | First `persist_channel_inbound` |
| 17 | `20260827000004_external_channel_generalization.sql` | Replaces the scope check and `persist_channel_inbound` for every non-`in_app` channel |
| 18 | `20260827000005_whatsapp_channel.sql` | WhatsApp enum values and secret columns `provider_access_token`, `webhook_verify_token` |
| 19 | `20260827000006_email_channel.sql` | Email enum values only |
| 20 | `20260828000001_sms_channel.sql` | SMS enum values only |
| 21 | `20260830000001_channel_account_lifecycle_rls.sql` | Channel-account insert/update limited to owner and admin |
| 22 | `20260830000002_channel_identity_attach.sql` | Identity update policy and `attach_channel_identity_lead` |
| 23 | `20260831000001_organization_sales_profiles.sql` | `organization_sales_profiles` |
| 24 | `20260909000001_telegram_channel.sql` | Telegram enum values only |
| 25 | `20260912000001_lead_qualification_facts.sql` | `leads.qualification_facts`, `qualification_updated_at`, tool name `record_customer_facts`, result type `lead` |

Enum additions use `ADD VALUE IF NOT EXISTS` in their own files and do not use the new value in the same file. That is valid inside the transaction Supabase uses to apply one migration.

### Can this rebuild production?

| Question | Answer |
| --- | --- |
| Empty schema for the current app? | Yes, if all 25 files are applied in order on Supabase. |
| Ordering dependencies correct? | Yes, from static review. |
| Missing tables the app queries? | No. Every `.from("...")` table is created by these files. |
| Missing RPCs the app calls? | No. The four calls are `claim_ai_execution_jobs`, `claim_channel_delivery_jobs`, `persist_channel_inbound`, and `attach_channel_identity_lead`. |
| Extensions the SQL creates? | None. `gen_random_uuid()` is built into PostgreSQL 13 and later. No `CREATE EXTENSION` statement exists. |
| Supabase Auth required? | Yes. `profiles` and memberships reference `auth.users`. The signup trigger is `AFTER INSERT ON auth.users`. |
| Storage buckets? | None. The app never calls Storage. |
| Realtime? | None. The app never subscribes to Realtime. |
| `seed.sql` required? | No. It contains comments only. The header says not to run it on production. |
| Configuration that is not in git? | Yes. See section 6. |
| Old rows? | No. There is no dump in this repository. |

This conclusion is from reading the SQL and the query call sites. The migrations were not executed during this audit.

---

## 4. Database schema and security analysis

### Enums

| Enum | Values |
| --- | --- |
| `member_role` | `owner`, `admin`, `agent` |
| `lead_source` | `website`, `referral`, `cold_call`, `email_campaign`, `social_media`, `portal`, `other` |
| `lead_status` | `new`, `contacted`, `qualified`, `unqualified`, `lost`, `converted` |
| `lead_activity_type` | `note`, `call`, `email`, `meeting`, `status_change`, `conversation`, `follow_up`, `appointment`, `ai` |
| `conversation_channel` | `in_app`, `test`, `whatsapp`, `email`, `sms`, `telegram` |
| `conversation_status` | `open`, `closed` |
| `message_direction` | `inbound`, `outbound` |
| `message_author_type` | `human`, `ai`, `system`, `customer` |
| `lead_follow_up_status` | `pending`, `completed`, `cancelled` |
| `appointment_status` | `scheduled`, `completed`, `cancelled` |
| `ai_execution_job_status` | `pending`, `processing`, `completed`, `failed` |
| `ai_tool_action_trust` | `autonomous`, `human_approval` |
| `ai_tool_action_status` | `pending`, `executing`, `executed`, `rejected`, `expired`, `failed` |
| `ai_sales_analysis_status` | `recorded`, `failed` |
| `ai_sales_recommendation_status` | `recorded`, `failed` |
| `ai_sales_recommendation_action` | `ask_qualification_question`, `provide_information`, `suggest_follow_up`, `suggest_appointment_approval`, `suggest_human_handoff`, `wait_for_customer`, `defer_existing_control` |
| `channel_account_status` | `active`, `paused`, `disabled` |
| `channel_kind` | `test`, `whatsapp`, `email`, `sms`, `telegram` |
| `ai_execution_trigger_source` | `operator`, `channel_ingress` |
| `channel_message_direction` | `inbound`, `outbound` |
| `channel_delivery_status` | `not_applicable`, `queued`, `sent`, `delivered`, `failed` |
| `channel_delivery_job_status` | `pending`, `processing`, `completed`, `failed` |

`channel_kind` has no `in_app` value. In-app conversations do not have a channel account.

### Tables

Every tenant table has `organization_id` except `profiles`, which is one row per auth user. `organizations` is the tenant root.

| Table | Role | Notable constraints |
| --- | --- | --- |
| `organizations` | Tenant root. `name`, `slug`, `deleted_at`. | Unique slug among rows where `deleted_at` is null. |
| `profiles` | `id` equals `auth.users.id`. `display_name`, `avatar_url`. | Created only by `handle_new_user`. |
| `organization_members` | User, role, `invited_by`. | Unique `(organization_id, user_id)`. |
| `organization_sales_profiles` | One sales brief per organization. | Unique `organization_id`. Text length checks. |
| `leads` | CRM lead, owner, source, status, score, notes, `qualification_facts` jsonb, `qualification_updated_at`. | Email format check. Score 0–100. |
| `lead_activities` | Append-only activity. No `updated_at`. | Content length 1–2000. |
| `conversations` | Lead thread. `channel`, `status`, `requires_human`, `ai_paused_at`, optional channel account and identity. | One open `in_app` conversation per lead. One open external conversation per identity. In-app rows must have null channel FKs. External rows must have both. |
| `messages` | Body, direction, `author_type`, `author_user_id`, `in_reply_to_message_id`, optional `channel_identity_id`. | Composite FK to conversation and organization. Unique in-reply target per organization. |
| `lead_follow_ups` | Title, notes, `due_at`, status, assignee, `idempotency_key`. | Same-org trigger against the lead. |
| `appointments` | `starts_at`, `ends_at`, status, location, notes, assignee, `idempotency_key`. | `ends_at` must be after `starts_at` when set. |
| `ai_execution_jobs` | Queue for one inbound message. Attempts, lease, `trigger_source`. | Unique per organization and inbound message. |
| `ai_tool_actions` | Ledger for `create_follow_up`, `create_appointment`, `record_customer_facts`. | Unique per organization, inbound message, tool, and input hash. Result type `lead_follow_up`, `appointment`, or `lead`. |
| `ai_sales_analyses` | Persisted analysis for an inbound message. | Unique per organization and inbound message. |
| `ai_sales_recommendations` | Recommended next action and reason codes. | Reason codes checked by trigger. |
| `channel_accounts` | Provider destination for whatsapp, email, sms, telegram, or test. | Unique destination per org and channel. Created by an auth user. |
| `channel_account_secrets` | `webhook_secret` (32–128 chars), optional `provider_access_token` (1–4096), optional `webhook_verify_token` (1–256). | Primary key is the channel account id. |
| `channel_identities` | External address, optional lead. | Unique address per account. Same-org trigger when a lead is set. |
| `channel_message_refs` | Provider message id, delivery status, errors. | Unique per message. Unique inbound provider id per account. |
| `channel_delivery_jobs` | Outbound outbox. Attempts and lease. | Unique per organization and message. |

There is no `properties` table, no `invitations` table, and no billing table.

### Functions and triggers

| Function | Security | Who may execute | Used for |
| --- | --- | --- | --- |
| `handle_updated_at` | Trigger | Trigger only | `updated_at` |
| `handle_new_user` | Definer, `search_path = public` | Trigger on `auth.users` | Profile, organization, owner membership |
| `is_org_member` | Definer | `service_role` after migration 2 | Helper. Not called by current feature code. |
| `get_org_role` | Definer | `service_role` after migration 2 | Helper. Not called by current feature code. |
| `auth_user_role_in_org` | Definer | `authenticated`, `service_role` | RLS policies |
| `enforce_*_same_org` and `enforce_conversation_channel_scope` | Definer | Triggers | Cross-row tenant checks |
| `enforce_ai_tool_action_scope`, analysis scope, recommendation scope, reason codes | Definer | Triggers | AI row consistency |
| `claim_ai_execution_jobs` | Invoker | `authenticated`, `service_role` | `FOR UPDATE SKIP LOCKED` lease |
| `claim_channel_delivery_jobs` | Invoker | `authenticated`, `service_role` | Delivery lease |
| `persist_channel_inbound` | Invoker | `service_role` only | Idempotent inbound message insert |
| `attach_channel_identity_lead` | Invoker | `authenticated` | Operator attaches an identity to a lead and updates open external conversations |

Cron and webhooks call the claim and persist functions with the service-role client. Operator attach uses the signed-in user, so RLS still applies.

Triggers also maintain `updated_at` on the tables that have that column. `lead_activities` and `messages` do not have `updated_at`. `channel_account_secrets` does not have `updated_at`.

### Row Level Security

RLS is enabled on all 19 public tables. Final policies:

| Table | Select | Insert | Update | Delete |
| --- | --- | --- | --- | --- |
| `profiles` | Own row | Trigger only | Own row | No policy |
| `organizations` | Members | Trigger only | Owner, admin | No policy |
| `organization_members` | Members of that org | Owner, admin | Owner, admin | Owner, admin |
| `organization_sales_profiles` | Members | Owner, admin | Owner, admin | No policy |
| `leads` | Members | Members | Members | Owner, admin |
| `lead_activities` | Members | Members | No policy | No policy |
| `conversations` | Members | Members | Members | No policy |
| `messages` | Members | Members | No policy | No policy |
| `lead_follow_ups` | Members | Members | Members | No policy |
| `appointments` | Members | Members | Members | No policy |
| `ai_execution_jobs` | Members | Members | Members | No policy |
| `ai_tool_actions` | Members | Members | Members | No policy |
| `ai_sales_analyses` | Members | Members | Members | No policy |
| `ai_sales_recommendations` | Members | Members | Members | No policy |
| `channel_accounts` | Members | Owner, admin | Owner, admin | No policy |
| `channel_account_secrets` | No authenticated policy | No authenticated policy | No authenticated policy | No authenticated policy |
| `channel_identities` | Members | Service role only | Members | No policy |
| `channel_message_refs` | Members | Service role only | Service role only | No policy |
| `channel_delivery_jobs` | Members | Members | Members | No policy |

"Members" means `auth_user_role_in_org(organization_id)` is not null, except `profiles`, which uses `auth.uid() = id`.

`channel_account_secrets` is enabled for RLS and has zero policies on purpose. The comment in the substrate migration says members must not read webhook secrets. The service role bypasses RLS. Application code writes secrets only through `createAdminClient()` after an owner/admin check.

Authenticated grants on ordinary tables are not repeated in the migration files. A new Supabase project grants `anon`, `authenticated`, and `service_role` access to `public` through its default privileges. That is a platform default, not a statement in git. Do not apply these files to a bare PostgreSQL instance and expect the Data API or the auth trigger to work.

Soft delete exists on `organizations.deleted_at` only. Leads and messages are not soft-deleted. Lead delete is a hard delete for owners and admins.

---

## 5. Full application feature inventory

Status meanings: **working** means the UI and API are implemented against the schema; **partial** means a page or rule exists but the documented product behavior is not finished; **not built** means a route or document mentions it and the implementation is a placeholder or absent.

| Feature | Status | Application files | Tables | Auth | RLS | External / env | Rebuild dependency |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Sign in | Working | `src/modules/auth/actions.ts`, `src/app/(auth)/login/page.tsx`, `src/proxy.ts` | `auth.users` | Public | n/a | Supabase Auth URL, anon key | New project keys and a confirmed user |
| Public sign-up | Off by default | `src/modules/auth/public-signup.ts`, `src/app/(auth)/sign-up/page.tsx` | Trigger writes `profiles`, `organizations`, `organization_members` | Public only if `ALLOW_PUBLIC_SIGNUP=true` | Trigger bypasses RLS | Site URL if confirmations are on | Leave the flag unset for the first admin. Create that user in the dashboard. |
| Sign out | Working | `signOutAction` | Auth session | Session | n/a | None | Cookie domain stays the Vercel host |
| Profile read | Working | `src/modules/auth/queries.ts`, Settings page | `profiles` | Session | Own row | None | Trigger must have run |
| Organization switch | Working | `src/modules/organizations/actions.ts` | `organization_members`, `organizations` | Session | Member select | Cookie `zeus_organization_id` | User must already have a membership |
| Organization rename | Working | `src/modules/organizations/components/organization-settings-form.tsx`, `PATCH /api/v1/organizations/:id` | `organizations` | Owner or admin | Update policy | None | None beyond membership |
| Member list | Working, read-only | `GET /api/v1/organizations/:id/members` | `organization_members`, `profiles` | Member | Member select | None | No invite UI. Extra users must be inserted deliberately later. |
| Sales profile | Working | `src/modules/organizations/sales-profile.ts`, `GET`/`PUT /api/v1/organizations/:id/sales-profile` | `organization_sales_profiles` | Member read; owner/admin write | Matching policies | None | Empty until an owner saves it. AI treats it as company context. |
| Overview dashboard | Working | `src/app/(dashboard)/dashboard/page.tsx`, `src/modules/dashboard/` | Leads and related counts through existing queries | Session and current org | Member | None | Empty org shows zeros, not an error |
| Leads | Working | `src/modules/leads/`, `src/app/(dashboard)/dashboard/leads/` | `leads` | Member | Member write; owner/admin delete | None | None |
| Qualification facts | Working | `src/modules/leads/qualification-write.ts`, lead qualification route | `leads.qualification_facts`, `ai_tool_actions` | Member | Lead update | AI path also needs OpenAI | Migration 25 must be applied |
| Lead activities | Working | `src/modules/leads/activities/`, activity page | `lead_activities` | Member | Insert and select | None | Append-only |
| In-app conversations and messages | Working | `src/modules/conversations/` | `conversations`, `messages` | Member | Insert, select; conversation update | None | One open in-app thread per lead |
| Follow-ups | Working | `src/modules/follow-ups/` | `lead_follow_ups` | Member | Member | None | Same-org trigger |
| Appointments | Working | `src/modules/appointments/` | `appointments` | Member | Member | None | End time must be after start |
| AI process | Working, provider required in production | `src/modules/ai/service.ts`, conversation `ai/process` route | `messages`, `conversations`, `ai_execution_jobs` | Member, or service role for channel ingress | Job policies; cron uses service role | `AI_PROVIDER`, `OPENAI_API_KEY`, optional model and token limits. Production and Vercel preview fail closed without OpenAI. | Jobs do nothing useful until the key is set |
| AI analyses and recommendations | Working | `src/modules/ai/analysis/`, `src/modules/ai/recommendation/` | `ai_sales_analyses`, `ai_sales_recommendations` | Member | Member | Same OpenAI dependency | Migration 12 and 13 |
| Tool actions and human approval | Working | `src/modules/ai/actions/`, `src/modules/ai/execution/`, action-center routes | `ai_tool_actions`, follow-ups, appointments, leads | Member; approve/reject is an operator action | Member update | OpenAI to create the pending action | High-trust tools stay pending until a person approves |
| Pause, resume, handoff | Working | conversation `ai/pause`, `ai/resume`, `ai/escalate` | `conversations.requires_human`, `ai_paused_at` | Member | Conversation update | None | None |
| AI Agent page | Working | `src/app/(dashboard)/dashboard/ai-agent/page.tsx`, action center components | Recommendations and tool actions | Session | Member | OpenAI for new runs | Empty until a conversation is processed |
| Channel accounts | Working | `src/modules/channels/accounts.ts`, channels page | `channel_accounts`, `channel_account_secrets` | Owner/admin to create or rotate; members can list accounts | Secrets have no member policy | Provider tokens are stored in the table, not in env. Optional `WHATSAPP_GRAPH_API_VERSION` (default `v21.0`). | Old secrets are gone. Accounts must be created again. Webhook URLs include the new account UUID. |
| Channel identities | Working | `src/modules/channels/identities.ts`, identities page | `channel_identities`, `leads`, `conversations` | Member | Select and update; attach RPC | None | Inbound ingest creates identities with the service role |
| WhatsApp | Working, text only | `src/modules/channels/adapters/whatsapp/` | Channel tables | Webhook is unsigned by session; HMAC uses the stored app secret | Service role for ingest | Graph token, app secret, verify token, phone number id, all stored per account | Re-register the callback URL in Meta |
| Email (Resend) | Working, text only | `src/modules/channels/adapters/email/` | Channel tables | Svix signature with the stored secret | Service role | Resend API key stored per account. `RESEND_API_KEY` in env is unused by this channel. | Re-create the receiving webhook in Resend |
| SMS (Telnyx) | Working, text only | `src/modules/channels/adapters/sms/` | Channel tables | Ed25519 over timestamp and raw body | Service role | Telnyx API key and public key stored per account. `TELNYX_API_KEY` in env is unused. | Re-point the Telnyx messaging webhook |
| Telegram | Working, text only | `src/modules/channels/adapters/telegram/` | Channel tables | `X-Telegram-Bot-Api-Secret-Token` | Service role | Bot token and generated secret stored per account. `setWebhook` runs only when an owner or admin calls the telegram-webhook route. | Register the webhook again after the account exists. `NEXT_PUBLIC_APP_URL` must be the public origin. |
| Test channel | Working | Generic ingest path | `channel_kind = test` | Signed webhook | Service role | Secret stored on the account | Recreate only if you still use it |
| Delivery reliability | Working | `src/modules/channels/delivery/` | `channel_delivery_jobs`, `channel_message_refs` | Cron bearer, or `after()` on the request | Service role for the drain | `CRON_SECRET` and an external 1-minute HTTP cron. See `docs/pilot-drain-scheduler.md`. | At-least-once. A lost provider response can duplicate a send. |
| AI job drain | Working | `src/app/api/v1/internal/ai-jobs/drain/route.ts` | `ai_execution_jobs` and then delivery jobs | `Authorization: Bearer <CRON_SECRET>` | Service role inside the worker | Same cron. `maxDuration` 60 seconds. | Without the cron, retries wait for another inbound message |
| Properties | Not built | `src/app/(dashboard)/dashboard/properties/page.tsx` | None | Session via the dashboard layout | n/a | None | Do not invent a table |
| Analytics | Not built | `src/app/(dashboard)/dashboard/analytics/page.tsx` | None | Session | n/a | None | Placeholder only. Not in the sidebar. |
| Invitations | Not built | Mentioned only in `ARCHITECTURE.md` | None | n/a | n/a | n/a | Do not expect an invite email |
| Billing / Stripe | Not built | Commented names in `.env.example` | None | n/a | n/a | Not read by code | Ignore |
| File storage | Not built | Local config enables Storage. No application calls. | None | n/a | n/a | No bucket | Do not create a bucket for this recovery |
| Account deletion, export, org transfer | Not built | Settings copy says so | n/a | n/a | n/a | n/a | None |

Dashboard layout requires a session. Data pages then require a current organization. If the trigger did not create a membership, the overview tells the user to contact support.

---

## 6. Missing dependencies and configuration

These are required for a working production app and are not stored in git.

| Dependency | Where it lives today | Effect if missing after rebuild |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Vercel Production | App cannot start. Public env parse throws. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Vercel Production | Same. |
| `SUPABASE_SERVICE_ROLE_KEY` | Vercel Production | Server import of `serverEnv` throws. Cron, webhooks, and secret writes fail. |
| `NEXT_PUBLIC_APP_URL` | Vercel Production | Webhook URLs and the documented cron target are wrong if this is still `http://localhost:3000`. |
| `CRON_SECRET` | Vercel Production, and the header configured in the external cron | Drain returns 401. Retries and lease reclaim stall. |
| External 1-minute HTTP cron | Not in the repo. Documented as cron-job.org or equivalent. | Same stall. Vercel Hobby cannot run a sub-daily cron. There is no `vercel.json`. |
| `OPENAI_API_KEY` and `AI_PROVIDER=openai` | Vercel Production | Production AI calls fail closed. CRM still works. |
| Supabase Auth Site URL and redirect URLs | Dashboard, not git | Confirmation and recovery links go to the wrong host. The lost project sent at least one confirmation to `http://localhost:3000`. |
| Email confirmation policy | Dashboard | A user who is not confirmed cannot sign in with password. |
| Channel provider credentials | Were rows in `channel_account_secrets` | WhatsApp, email, SMS, and Telegram stay disconnected until an owner creates new accounts and the providers are updated. |
| Historical CRM and AI rows | Lost database | Cannot be reconstructed from migrations. |
| Database region of the old project | Not recorded | Choose a new region. It cannot be changed later. |
| Direct database password | Supabase dashboard | Not used by the Next.js app. Required if you use the CLI to push migrations. |

`VERCEL_ENV` is set by Vercel. The AI provider uses it to refuse a mock provider in production and preview.

Do not put channel API keys in `RESEND_API_KEY` or `TELNYX_API_KEY`. The channel code does not read those names.

---

## 7. Exact Supabase recreation instructions

Do this only after you approve the plan. The steps below are the procedure to follow then. They were not executed for this audit.

### 7.1 Create the project

In the Supabase dashboard, under the account you want to own ZEUS:

1. Create a new project. Suggested name: `zeus-production`. The name is a label. The app identifies the project by the URL ref, not by this name.
2. Generate a database password and store it in a password manager. The Next.js app does not use this password. The Supabase CLI does.
3. Region: the old region is not in git. Pick the closest region the create-project form offers to the operators and customers. Region cannot be changed after creation. Do not copy a region code from an older note unless you have confirmed it in the form.
4. Postgres version: `supabase/config.toml` records major version 15 for local development. The SQL uses `EXECUTE FUNCTION` and `ADD VALUE IF NOT EXISTS`, which require Postgres 15 as used by this repo, and also run on newer Supabase Postgres versions. Choose 15 if it is offered. Otherwise accept the dashboard default when it is 15 or newer. Do not choose a version older than 15.
5. Leave the Data API enabled. That is the default and the app depends on it.
6. Do not enable extra extensions, Storage buckets, Realtime publications, or third-party auth providers during creation.
7. Wait until the project status is healthy before running SQL.

### 7.2 Extensions

No migration enables an extension. Do not add `pgvector`, `pg_cron`, `uuid-ossp`, or wrappers. `gen_random_uuid()` is already available. `pgcrypto` is not referenced.

### 7.3 Apply the migrations

Use the Supabase CLI. It applies `supabase/migrations` in filename order and records each file in `supabase_migrations.schema_migrations`. A later `db push` will not replay them.

From a checkout of this repository, after the project exists:

```bash
npx supabase login
npx supabase link --project-ref <new-project-ref>
npx supabase db push
```

`link` asks for the database password. `db push` prints the migration list before applying it. Confirm the list is the 25 files in section 3 and nothing else.

Do not run:

- `supabase db reset` against the hosted project
- `supabase/seed.sql`
- a hand-written replacement schema

If you cannot use the CLI, the fallback is the dashboard SQL editor: open each file in the order in section 3, run it alone, and stop on the first error. The SQL editor does not write `schema_migrations`. If you later run `db push`, the CLI may try to apply the same files again. Prefer the CLI so the history exists once.

### 7.4 Confirm the schema

In the SQL editor:

```sql
select version
from supabase_migrations.schema_migrations
order by version;
```

Expected after a CLI push: 25 versions, from `20260819000001` through `20260912000001`.

```sql
select tablename
from pg_tables
where schemaname = 'public'
order by tablename;
```

Expected application tables:

`ai_execution_jobs`, `ai_sales_analyses`, `ai_sales_recommendations`, `ai_tool_actions`, `appointments`, `channel_account_secrets`, `channel_accounts`, `channel_delivery_jobs`, `channel_identities`, `channel_message_refs`, `conversations`, `lead_activities`, `lead_follow_ups`, `leads`, `messages`, `organization_members`, `organization_sales_profiles`, `organizations`, `profiles`.

```sql
select tgname
from pg_trigger t
join pg_class c on c.oid = t.tgrelid
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'auth'
  and c.relname = 'users'
  and not t.tgisinternal
  and tgname = 'on_auth_user_created';
```

Expected: one row. If this trigger is missing, do not create the admin user yet.

### 7.5 Seed

Do not execute `supabase/seed.sql`. It inserts no rows. Its comments describe local-only accounts and say not to run it on production.

---

## 8. Vercel reconnection instructions

Still do this only after approval, and only after section 7 has succeeded. Changing these variables and redeploying is a production change. This audit did not do it.

`NEXT_PUBLIC_*` values are inlined at build time. Saving them in Vercel is not enough. Production must be redeployed afterward.

Set these on the Vercel project that serves `ai-engine-ecru.vercel.app`, environment **Production**.

| Variable | Public or secret | Purpose | Where to copy it |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Public | Supabase API origin. Required at startup. | Project Settings → API → Project URL. Shape `https://<ref>.supabase.co`. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public by design | Browser and cookie client. RLS still applies. Treat the value as a credential anyway: do not paste it into chat, tickets, or this report. | Project Settings → API → `anon` `public` key. |
| `SUPABASE_SERVICE_ROLE_KEY` | Secret | Bypasses RLS. Cron, webhooks, channel secrets. | Project Settings → API → `service_role` key. Reveal and copy once into Vercel only. |
| `NEXT_PUBLIC_APP_URL` | Public | Origin for webhook URLs and the cron target. | Set exactly `https://ai-engine-ecru.vercel.app` with no trailing slash. |
| `CRON_SECRET` | Secret | Bearer token for both drain routes. | Generate a new random string of at least 16 characters. Put the same value in the external cron header. Do not reuse a value from the lost project unless you still have it outside git and you accept that it may have been shared. |
| `AI_PROVIDER` | Configuration, server only | Selects the model provider. | Set `openai` for production. |
| `OPENAI_API_KEY` | Secret | LLM calls. | Your OpenAI account. Not a Supabase value. |
| `OPENAI_MODEL` | Configuration, server only | Optional. Default in code is `gpt-4o-mini`. | Set only if you want another model. |
| `AI_TIMEOUT_MS` | Configuration, server only | Optional request timeout. Code default is used when unset. | Optional. |
| `AI_MAX_OUTPUT_TOKENS` | Configuration, server only | Optional output cap. Code default is used when unset. | Optional. |
| `ALLOW_PUBLIC_SIGNUP` | Configuration, server only | Enables `/sign-up`. | Leave unset. Unset means disabled. |
| `WHATSAPP_GRAPH_API_VERSION` | Configuration, server only | Optional Graph version. Default `v21.0`. | Set only if Meta requires a different version. |

Do not set `RESEND_API_KEY` or `TELNYX_API_KEY` for channel delivery. Do not set the commented Stripe variables.

After the redeploy, update the external cron:

- Method: `GET`
- URL: `https://ai-engine-ecru.vercel.app/api/v1/internal/ai-jobs/drain`
- Header: `Authorization: Bearer <CRON_SECRET>`
- Interval: every 1 minute

Idle success body:

```json
{ "data": { "claimed": 0 } }
```

A missing or wrong bearer token returns 401.

### Auth URL configuration

In the new project: Authentication → URL configuration.

| Setting | Value |
| --- | --- |
| Site URL | `https://ai-engine-ecru.vercel.app` |
| Redirect URLs | `https://ai-engine-ecru.vercel.app/**` |
| Redirect URLs | `http://localhost:3000/**` |
| Redirect URLs | `http://127.0.0.1:3000/**` |

Authentication → Providers:

- Email: enabled
- Phone: disabled
- No OAuth provider is required by the code

Authentication → Email:

- For the first administrator, you will create the user with auto-confirm, so they can sign in immediately.
- Leave public signup disabled in Vercel.
- If you later set `ALLOW_PUBLIC_SIGNUP=true`, turn Confirm email on. The current `signUpAction` still redirects to `/dashboard` immediately. An unconfirmed user will be sent back to `/login` until they confirm. That is existing behavior. Do not change application code as part of the first recovery.

JWT expiry can stay at the Supabase default. Local config uses 3600 seconds. `src/proxy.ts` refreshes the cookie session on navigation.

No Storage bucket. No Realtime publication. No database webhooks. No Vault secrets are read by this app.

---

## 9. Initial administrator setup

The supported creation path is the auth trigger, not a manual insert into `organizations`.

1. Finish sections 7 and 8, including the redeploy, before creating the user. The trigger only needs the database. The redeploy is what lets that user sign in on the production site.
2. Authentication → Users → Add user.
3. Email: the operator address you want to own the first organization.
4. Password: choose a new password and store it outside the repository.
5. Turn on Auto Confirm so the user can sign in with `signInWithPassword`.
6. User metadata: `{ "full_name": "The Name You Want" }`. The trigger uses `full_name`, then the email local-part, as the profile display name and as the prefix of the organization name.
7. Save. The insert into `auth.users` runs `handle_new_user`.

Expected rows:

- `profiles.id` equals the new auth user id, with that display name
- one `organizations` row named `{display}'s Organization`
- one `organization_members` row with `role = owner`

8. Open `https://ai-engine-ecru.vercel.app/login` and sign in.
9. Settings → rename the organization if you do not want the generated name. Slug stays as the trigger generated it. The settings form updates the name.

Do not create the organization with a SQL insert unless the trigger failed and you have confirmed `on_auth_user_created` is absent. If the trigger failed, stop and inspect the Postgres logs. A manual insert that skips `profiles` or membership will leave the user unable to pass `getCurrentOrganization()`.

Do not enable public signup to create this first user.

Additional staff are not supported by an invite flow. Adding them is a later, explicit decision. It is not part of this recovery.

---

## 10. Recovery verification checklist

Run these after the new project is linked, the migration push has succeeded, Vercel Production has the new values, and a deployment has finished. Replace nothing in git during the checks.

### Database

```sql
select count(*) from supabase_migrations.schema_migrations;
```

Expected: `25` when the CLI was used.

```sql
select count(*) from public.organizations;
```

Expected before the admin user exists: `0`. Expected after section 9: `1`.

### Connectivity and auth

| Step | Action | Expected |
| --- | --- | --- |
| Health | `curl -sS https://ai-engine-ecru.vercel.app/api/v1/health` | HTTP 200 and `"status":"ok"`. This does not prove Postgres. |
| Anonymous dashboard | Open `/dashboard` in a private window | Redirect to `/login`. |
| Sign-up gate | Open `/sign-up` | Redirect to `/login` while `ALLOW_PUBLIC_SIGNUP` is unset. |
| Login | Sign in as the admin | Lands on `/dashboard`. Overview loads, not "No organization found". |
| Session refresh | Wait, then navigate from Overview to Leads | Still signed in. `src/proxy.ts` refreshes the cookie. |
| Profile | Settings | Account name matches `full_name`. Organization role is `owner`. |
| Wrong password | Sign in with a bad password | Form error "Invalid email or password". No session. |
| Sign out | Use the shell sign-out control | Returns to `/login`. `/dashboard` redirects again. |

### Tenant isolation

There is only one organization after the first user is created, so a full cross-tenant proof needs a second user who is not a member. Until that user exists, check the single-tenant path:

| Step | Action | Expected |
| --- | --- | --- |
| Member API | While signed in, the app calls organization routes with the org id | 200 |
| Forged org id | `curl` an organization route with another UUID and no cookie | 401 |
| Forged org id with a valid session | Call `/api/v1/organizations/<not-your-org>/leads` with the session cookie | 403 or an empty authorization failure, not another tenant's rows |

Do not disable RLS to make a test pass.

### CRM

| Step | Action | Expected |
| --- | --- | --- |
| Create lead | Leads → create, with first and last name | Lead appears in the list and in the detail page |
| Update lead | Change status | Detail shows the new status |
| Activity | Add a note on the lead | Activity page and the lead timeline show it |
| Conversation | Open or create the in-app conversation and send a message | Message is stored. A second open in-app conversation for the same lead is rejected by the unique index. |
| Follow-up | Create a follow-up with a due time | It appears under Follow-ups |
| Appointment | Create an appointment whose end is after the start | It appears under Appointments |
| Bad appointment | End before start | Database check rejects it |

### AI and jobs

| Step | Action | Expected |
| --- | --- | --- |
| Drain auth | `curl -sS -D- https://ai-engine-ecru.vercel.app/api/v1/internal/ai-jobs/drain` | 401 |
| Drain secret | Same URL with `Authorization: Bearer <CRON_SECRET>` | 200 and `"claimed":0` when the queue is empty |
| Process | From a conversation, run AI processing after `OPENAI_API_KEY` is set | A job row moves to `completed` or `failed` with an error code. An analysis and a recommendation row exist on success. |
| Approval tool | If the model proposes a follow-up or appointment that requires approval | A pending `ai_tool_actions` row. Nothing is written to follow-ups or appointments until approval. |
| Mock provider | Do not set `AI_PROVIDER=mock` on Production | Production refuses the mock provider. |

### Channels

Skip live provider sends until CRM and AI are confirmed.

| Step | Action | Expected |
| --- | --- | --- |
| Create account | Owner creates a channel account in the UI | `channel_accounts` row exists. Secret row exists and is not returned to the browser. |
| Webhook URL | Copy the URL the UI builds | `https://ai-engine-ecru.vercel.app/api/v1/channels/accounts/<new-uuid>/webhook` |
| Provider | Update Meta, Resend, Telnyx, or Telegram to that new URL | Old URLs pointed at old account UUIDs and will not match. |
| Telegram | Owner runs the telegram webhook registration action | Telegram `setWebhook` is called with the new URL. It does not run at process startup. |

### Deployment

| Step | Action | Expected |
| --- | --- | --- |
| Production deployment | Vercel deployment that was built after the new env values | Login works against the new project ref |
| Old ref | Browser network calls from the app | Host is the new `*.supabase.co` ref, not `xksqqpjrwadgkekfyusn` |

---

## 11. Risks, limitations, and unresolved questions

### Risks and limitations

- This audit did not apply the SQL. A failure would appear on the first `db push`, not in this document. The likely causes are a partial run, a Postgres version older than 15, or running the files out of order.
- Production data is gone unless a backup exists outside this repository. Migrations cannot revive it.
- Channel secrets were in the lost database. Providers must be reconfigured. Message history on the ZEUS side starts empty even if the provider still has its own history.
- `GET /api/v1/health` does not check Supabase. Use login and a lead insert as the connectivity proof.
- Service-role use is intentional for webhooks, secret rows, and the cron drain. A wrong `SUPABASE_SERVICE_ROLE_KEY` in a client bundle would be a serious leak. The code marks that module `server-only`. Do not add the key to a `NEXT_PUBLIC_` name.
- `channel_account_secrets` has RLS and no policies. That is correct. Do not add a member `SELECT` policy during recovery.
- Email confirmation and the Site URL are dashboard settings. The local `config.toml` turns confirmations off and uses localhost. Copying that file into production Auth would send links to localhost.
- Public signup is off. Turning it on creates a new organization for every new auth user because of the trigger. That may not be what you want for staff accounts.
- There is no invite flow, no property module, and no analytics. `ARCHITECTURE.md` is not a build list for this recovery.
- Delivery is at-least-once. Rebuilding the database does not make provider sends exactly-once.
- The one-minute cron is outside Vercel. Forgetting to update it leaves AI retries and outbound delivery dependent on the next inbound event.
- `src/lib/db/types.ts` omits `attach_channel_identity_lead` from its `Functions` map. Runtime calls cast the client. No code change is required for recovery.
- Table privileges for `anon` and `authenticated` come from Supabase default privileges, not from `GRANT` statements in the migrations. Function execute privileges that the app needs are in the SQL.

### Unresolved questions

These do not block the schema plan. They do block a claim that production will behave exactly as before.

1. Is there a Supabase backup, PITR snapshot, or `pg_dump` of `xksqqpjrwadgkekfyusn` outside this repo? If yes, restoration is a different plan and should be decided before creating a new empty project.
2. Which Supabase account should own the replacement? The dashboard display name of the lost project was not stored in git.
3. Which region should the new project use?
4. What is the administrator email and display name for the first organization?
5. Is the OpenAI key already present in Vercel, and should it be kept or rotated?
6. Is `CRON_SECRET` already set, and which external cron service is calling the drain URL?
7. Which channel providers were live (WhatsApp, Resend, Telnyx, Telegram), and who can create new credentials?
8. Should public signup stay disabled after recovery?
9. Do you want the first organization renamed to a specific legal name after the trigger creates `{display}'s Organization`?

### What happens after approval

No application code change is required to point ZEUS at a new Supabase project. The implementation phase is configuration:

1. You create the empty project and confirm the region and Postgres version.
2. You, or an agent you explicitly approve, run `supabase link` and `supabase db push` for the 25 files.
3. You set Auth Site URL and redirect URLs.
4. You replace the Vercel Production variables and redeploy.
5. You create the confirmed admin user and sign in.
6. You verify the checklist in section 10.
7. You recreate channel accounts and update provider webhooks only after CRM login works.
8. You point the external cron at the drain route.

Stop if `db push` fails or if `on_auth_user_created` is missing. Do not invent a parallel schema.
