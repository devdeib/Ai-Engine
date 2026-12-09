# ZEUS full product, architecture, security, and production-readiness audit

**Product:** ZEUS (repository name: Virtual Gravity AI Sales Engine)  
**Repository:** `devdeib/Ai-Engine`  
**Audited commit:** `823cffca4baaf45aef26828d15cad422b926480d`  
**Commit subject:** Merge pull request #44 — hide workspace navigation without an accessible organization  
**Audit date:** 9 December 2026, 17:26 onward (Asia/Riyadh, UTC+3)  
**Method:** Read-only. No application code, tests, migrations, environment values, Supabase settings, or Vercel settings were changed. No packages were installed. No production data was written.

`PROJECT_STATUS.md` is not a live inventory. Its body still describes an empty pre-initialization repository. The banner dated 2026-08-28 is narrower and matches the channel code more closely. This report uses the source tree, migrations, tests, GitHub Actions, and Vercel project metadata.

## Evidence labels

| Label | Meaning |
| --- | --- |
| Code | Read from the audited tree |
| Tests (present) | A test file exists. This audit did not execute Vitest |
| Tests (CI) | GitHub Actions ran the check on this commit and it succeeded |
| Deploy | Read from Vercel project or deployment metadata. Secret values were not decrypted |
| Not verified | Could not be confirmed from this environment |

## 1. Executive summary

ZEUS is a real multi-tenant Next.js application with a working CRM core, a bounded AI sales pipeline, four external channel adapters, and a platform-admin access-control console. It is deployed. The production deployment of this exact commit is `READY`, and `www.zeusengine.co` is a verified production domain.

It is not a commercially complete real-estate product. Billing does not exist. Property inventory is a placeholder. Follow-ups and appointments are database tasks, not messages or calendar events. WhatsApp, the channel a UAE brokerage actually uses, can send and receive plain text only, with no message templates and no provider idempotency. Analytics, the global activity page, team invites, data export, and account deletion are missing. The AI agent can write customer facts and follow-up tasks without a human approval step, and there is no per-tenant token budget.

The honest launch position is a **controlled pilot**, and only after an operator confirms the production AI provider, the drain scheduler, and one real channel. It is not ready for a limited public launch or a commercial launch.

## 2. Current product status

What a signed-in member of an entitled organization can do today, based on routes and modules:

- Sign in, confirm email, set a password from an auth link, and sign out.
- Land in a company workspace created at signup, when public signup is enabled.
- Create and edit leads, qualification facts, conversations, follow-up tasks, and appointments.
- Connect WhatsApp, email, SMS, or Telegram accounts and match inbound identities to leads.
- Let the AI agent answer an inbound message, pause or escalate a conversation, and approve or reject a proposed appointment.
- If the user is a platform admin: list organizations, open a read-only detail page, grant or revoke access, suspend or reactivate, and read an audit log.

What they cannot do:

- Pay, start a trial that expires, or be cut off by a subscription.
- Invite a teammate from the product.
- Import a property catalogue.
- See a real analytics funnel.
- Have a due follow-up send itself.
- Book a viewing on an external calendar.
- Export or delete the company account from Settings.
- Use a marketing site. `/` redirects to the dashboard, the check-email page, or login (`src/app/page.tsx`).

Public signup is fail-closed in code unless `ALLOW_PUBLIC_SIGNUP=true` and the database pilot switch `public_signup_enabled` are both on (`src/modules/auth/public-signup.ts`). The production variable exists. Its value was not decrypted. **Not verified** whether production signup is open.

## 3. Complete feature inventory

Classifications:

1. Implemented, and the behavior is covered by tests that exist in the tree (Vitest was not re-run here).
2. Implemented, with partial verification (mocks, or a runtime dependency this audit did not exercise).
3. Partially implemented.
4. UI-only or placeholder.
5. Not implemented.
6. Cannot be verified.

| Feature | Class | What exists | What is missing |
| --- | --- | --- | --- |
| Login, logout, email confirm, set password | 2 | `src/modules/auth/actions.ts`, `src/app/(auth)/auth/confirm/route.ts`, dashboard layout `getUser()` plus `isEmailConfirmed` | No in-app password-reset request screen. No MFA. No live Auth test |
| Public signup and company onboarding | 2 | `signUpAction`, `handle_new_user` in `supabase/migrations/20261201000001_company_onboarding.sql`, free entitlement in `20261202144205_free_access_no_organization_cap.sql` | Dual gate. No second-company UI. Production flag value not verified |
| Organization resolution | 1 | `getOrganizationResolution` in `src/modules/auth/queries.ts` filters memberships through `assertOrganizationEntitlement`. Cookie cannot add an org | — |
| Entitlements | 1 | App: `src/modules/entitlements/enforce.ts`. RLS: `organization_entitlement_allows_access` in `20261203131726_organization_entitlement_rls.sql`. CI SQL job passed | `expires_at` is ignored by design during free access |
| Platform admin bootstrap and shell | 2 | `src/modules/platform-admin/bootstrap.ts`, `guardPlatformAdminPage`, admin shell | First admin depends on `PLATFORM_ADMIN_BOOTSTRAP_EMAIL` (present in production, value not read) |
| Organization directory and details | 2 | `src/app/admin/(console)/(shell)/organizations/` | Members on the detail page are read-only. Admin home still says directory and audit are “coming in a later phase” (`src/app/admin/(console)/(shell)/page.tsx`) while those pages exist |
| Suspend and reactivate | 1 | `suspendOrganizationAccess` / `reactivateOrganizationAccess` in `src/modules/platform-admin/organization-access.ts`. Soft-deleted orgs cannot be reactivated (`20261204141118_reject_reactivate_soft_deleted_organization.sql`). Lifecycle SQL is in CI | No tenant-facing explanation beyond “You do not have access to this organization.” |
| Manual grant and revoke | 1 | Same module, actions `grant_manual` and `revoke_grant` | Grant does not clear a suspension. No paid grant |
| Platform audit log | 2 | `src/modules/platform-admin/audit-log.ts`, `src/app/admin/(console)/(shell)/audit/` | Entitlement and platform-admin events only. No export. No tenant audit log |
| CRM leads | 1 | `src/app/api/v1/organizations/[organizationId]/leads/`, `src/modules/leads/` | Hard delete (`deleteLead` in `src/modules/leads/actions.ts`). No import or export |
| Qualification and customer facts | 1 | `src/modules/leads/qualification.ts`, `qualification-write.ts`, lead detail UI, AI tool `record_customer_facts` | Derived qualification status is not the stored `leads.status` pipeline |
| Conversations and in-app messages | 1 | `src/modules/conversations/`, message APIs, thread UI | No delivery or read receipts |
| AI sales agent | 2 | `processConversationMessage` in `src/modules/ai/service.ts`, jobs, tools, handoff, action center | See section 6. Live model behavior not verified |
| Tenant sales profile | 1 | `sales-profile` API and settings form. Fed to the model as `TRUSTED_COMPANY_PROFILE` | No version history |
| Follow-ups | 3 | CRUD and an org queue. AI may create a task | Nothing sends them when `due_at` passes. Overdue is derived in the list route, not executed |
| Appointments | 3 | CRUD. AI `create_appointment` waits for human approval (`src/modules/ai/actions/write.ts`) | No calendar provider |
| Channel accounts and identities | 2 | Account CRUD, secret rotation, identity match UI, webhook route | Live provider calls not tested |
| WhatsApp | 2 | Meta Cloud API text send and signed inbound. See section 8 | No templates, media, or receipts |
| Email | 2 | Resend text send with `Idempotency-Key`. Svix inbound | No HTML, attachments, or campaigns |
| SMS | 2 | Telnyx text send and Ed25519 inbound | No provider idempotency. No MMS |
| Telegram | 2 | Bot API send, secret-token inbound, explicit `setWebhook` | No provider idempotency |
| Dashboard overview | 2 | `OverviewDashboard` loads leads `limit=20` and conversations `limit=5` | “Qualified” and the pipeline bars count only the loaded page, while “Total leads” uses `meta.count` |
| Analytics | 4 | `ComingSoon` in `src/app/(dashboard)/dashboard/analytics/page.tsx` | No metrics module |
| Global activity | 4 | Static sentence in `src/app/(dashboard)/dashboard/activity/page.tsx` | Lead-level timeline is real; this page is not |
| Properties | 4 | `ComingSoon` in `dashboard/properties/page.tsx` | No table, API, or module |
| Settings | 3 | Company and sales profile for owners and admins. Account card is read-only | Danger zone states deletion, transfer, and export are unavailable |
| Landing page | 5 | Authenticated redirect only | No public marketing site |
| Subscription and billing | 5 | `access_source` values `trial` and `paid` are allowed by the entitlement helper. Stripe keys are comments in `.env.example` | No Stripe client, webhook, plan, invoice, or payment-failure path. Contract test asserts the free-access migration does not contain `stripe` |
| Members and invites | 3 | `GET /api/v1/organizations/:id/members`. Confirm route accepts invite links | No invite sender in `src/`. No `members/route.test.ts` |
| In-app channel | 1 | Conversations without an external adapter | — |
| Health check | 2 | `GET /api/v1/health` returns `{ status: "ok" }` with no auth. Version string is still `1.0.0-phase1` | Does not check database or provider health |
| Signup resend rate limit | 1 | `src/modules/auth/resend-rate-limit.ts` and migration `20261202000001_signup_resend_rate_limits.sql` | Not one of the CI jobs |
| General API rate limit and CSRF middleware | 5 | Signup resend is the only application limiter found. Session cookies observed in tests use `sameSite: "lax"` | No Origin check on mutating APIs. `AGENTS.md` still requires both before production |

Navigation (`src/components/dashboard/dashboard-shell.tsx`): when an accessible organization exists, the shell shows Overview, Leads, Conversations, Activity, Follow-ups, Appointments, Channels, Channel Identities, AI Agent, and Settings. Analytics and Properties are reachable only by URL. With no accessible organization, workspace links are hidden (covered by `dashboard-shell.test.tsx`). Platform Admin appears only for platform admins.

## 4. Architecture assessment

### Shape

One Next.js App Router application. Feature code lives in `src/modules/<feature>/`. Route handlers live in `src/app/api/v1/`. UI lives in `src/components/` and module `components/` folders. Database access goes through the Supabase client and generated types in `src/lib/db/types.ts`, plus SQL functions for a few atomic operations (`persist_channel_inbound`, `claim_*`, `mutate_organization_entitlement`).

There is no `src/middleware.ts`. Session refresh and the dashboard/admin gate are in `src/proxy.ts`, which exports `proxy` (the Next.js 16 proxy entry). The file comment says API routes are excluded. The matcher does not exclude `/api`. API requests still run `getUser()` so the session cookie can refresh, and the redirect rules apply only to `/dashboard`, `/admin`, and the auth pages. Organization membership is intentionally not resolved in the proxy. Each API handler calls `getOrgContext`.

### Request flow for tenant data

1. `getAuthContext` calls `supabase.auth.getUser()` (`src/lib/api/auth.ts`). `getSession` is not used.
2. `requireOrgMembership` checks the user against `organization_members`.
3. `assertOrganizationEntitlement` reads `organizations.deleted_at` and `organization_entitlements` with the service-role client, because members cannot select those rows.
4. The handler validates the body with Zod and calls a module function that repeats the organization filter.

Server Actions exist for auth, lead and conversation mutations, follow-ups, appointments, organization switching, and platform-admin access changes (seven files contain `"use server"`). Most product reads and writes the UI performs go through `/api/v1` from client components.

### Strengths

- One AI provider interface. Feature code does not import an LLM SDK. OpenAI is called with `fetch` in `src/modules/ai/providers/openai.ts`.
- Channel adapters are a registry (`src/modules/channels/adapters/registry.ts`). An unknown channel throws. There is no silent fallback.
- Inbound persistence, AI reply idempotency, and delivery enqueue use unique keys so a retried webhook does not create a second conversation row or a second AI reply.
- Entitlement is enforced in the application and again in RLS.
- Service-role client construction is in `src/lib/supabase/admin.ts` with `server-only`.

### Weaknesses

- `PROJECT_STATUS.md` and the admin home page describe a product that the rest of the tree has already passed. Operators will trust the wrong document.
- Dashboard metrics are computed in the browser from one page of leads (`src/modules/dashboard/components/overview-dashboard.tsx`).
- AI jobs and channel deliveries are processed inside the request via `after()`, with a separate HTTP cron as the safety net (`docs/pilot-drain-scheduler.md`). There is no `vercel.json`, so Vercel Cron is not configured. That matches the documented Hobby constraint. The external one-minute caller is **not verified**.
- `src/lib/db/types.ts` is a large hand-maintained database type file. Drift from a migration that forgets to update it would not be caught by a generator in CI.
- Logging is a stdout JSON wrapper (`src/lib/logger.ts`). Nothing ships traces or errors to a monitoring product. No Sentry, Datadog, or OpenTelemetry package is in `package.json`.

### Scalability

The design is appropriate for a pilot on Vercel functions and Supabase. It will strain when many tenants send bursts: each inbound webhook can run AI and a provider HTTP call in the same invocation, tool rounds are synchronous, and there is no queue backlog metric. Connection pooling and Supabase plan limits were **not verified**.

## 5. Security findings

No confirmed cross-tenant read or write was found in the application paths reviewed. Tenant routes take `organizationId` from the URL and then prove membership. RLS policies for tenant tables combine `auth_user_role_in_org(organization_id)` with `organization_entitlement_allows_access(organization_id)`.

`user_metadata` is not used for authorization. Signup metadata is server-shaped. No `CREATE VIEW` exists, so the security-invoker view trap does not apply. `NEXT_PUBLIC_` variables in `.env.example` are the Supabase URL, the anon key, and the app URL. The service-role key is not given a public name in the repository.

### Finding S1 — Channel provider credentials are stored as plaintext text

- **Severity:** High
- **Status:** Confirmed in schema. Disk encryption of the hosted database is not verified.
- **Where:** `channel_account_secrets.webhook_secret` (`supabase/migrations/20260827000002_channel_substrate.sql`) and `provider_access_token` added in `20260827000005_whatsapp_channel.sql`, `20260827000006_email_channel.sql`, `20260828000001_sms_channel.sql`, `20260909000001_telegram_channel.sql`.
- **Evidence:** Columns are `TEXT`. Comments identify them as the Graph API bearer token, the Resend API key, the Telnyx API key, and the Telegram bot token. No application encryption, `pgsodium`, or Vault usage was found.
- **Impact:** A database backup, a service-role leak, or a SQL injection in a privileged function exposes every tenant’s channel credentials. RLS is enabled and there are no member policies, so a normal member JWT should not read the table through PostgREST. That limits the finding to privileged access, which is still the production secret store.

### Finding S2 — Authenticated members can call job-claim functions

- **Severity:** Medium
- **Status:** Confirmed grant. Cross-tenant claim was not shown; the functions are `SECURITY INVOKER` and the tables have RLS.
- **Where:** `GRANT EXECUTE ON FUNCTION public.claim_ai_execution_jobs(...) TO authenticated` in `20260822000001_ai_execution_jobs.sql`. The same grant exists for `claim_channel_delivery_jobs` in `20260827000002_channel_substrate.sql`.
- **Impact:** A member with the anon key and their JWT can claim jobs for organizations they belong to, outside the cron worker. That can stall AI replies or outbound delivery for their own tenant. It is an availability and queue-integrity bug, not a demonstrated cross-tenant data leak.

### Finding S3 — Organization members can be rewritten through PostgREST by an owner or admin

- **Severity:** Medium
- **Status:** Confirmed policy shape. A live exploit was not attempted.
- **Where:** Policy `"organization_members: owners and admins can update"` in `20261203131726_organization_entitlement_rls.sql`. It has `USING` and no column restriction. Postgres uses the `USING` expression as `WITH CHECK` when `WITH CHECK` is omitted, so the row must stay inside an entitled org where the caller is owner or admin. `role` and `user_id` are still mutable.
- **Impact:** An org admin can change another member’s role, including promoting themselves or someone else, without going through an application check. The product has no member-management UI, so this is a direct API issue.

### Finding S4 — Production service-role variable is flagged readable

- **Severity:** Medium
- **Status:** Confirmed by Vercel metadata. The value was not decrypted and is not reproduced here.
- **Where:** Vercel project `ai-engine` (`prj_jfLz2KDuiUvLmJ5A0pvOBkqAH8ZL`). `SUPABASE_SERVICE_ROLE_KEY` is type `encrypted` with visibility `config`, and the API returned `securityIssues: ["readable-secret"]`. `CRON_SECRET`, `OPENAI_API_KEY`, and `PENDING_CONFIRMATION_SECRET` are type `sensitive`.
- **Impact:** Anyone who can read project environment variables in the dashboard can read the key that bypasses RLS. The key is not in git.

### Finding S5 — Explicit mock AI provider is allowed in production

- **Severity:** High if the production value is `mock`. The value was not read, so the live impact is not verified.
- **Where:** `createAiProvider` in `src/modules/ai/providers/index.ts`. `AI_PROVIDER=mock` returns `MockAiProvider` before the production fail-closed branch. Missing configuration in `VERCEL_ENV=production|preview` throws. The test `providers/index.test.ts` records that explicit mock stays available in production-like runtimes.
- **Impact:** A mis-set variable would send scripted replies to real customers. Production does have an `AI_PROVIDER` variable and an `OPENAI_API_KEY`. Whether the provider variable is `openai` is **not verified**.

### Finding S6 — No application rate limit on webhooks or authenticated APIs

- **Severity:** Medium
- **Status:** Confirmed in code. Vercel Firewall and Supabase Auth rate limits were not inspected.
- **Where:** `src/app/api/v1/channels/accounts/[channelAccountId]/webhook/route.ts` has signature checks and no limiter. `GET /api/v1/health` is public. Signup resend is limited.
- **Impact:** A signed-but-replayed or simply expensive webhook storm, or an authenticated client looping AI process calls, can run up OpenAI and provider cost. There is no token budget (section 6).

### Finding S7 — CSRF protection is the cookie `SameSite` attribute, not an explicit control

- **Severity:** Low
- **Status:** Suspected residual risk. Confirmed absence of an Origin check.
- **Where:** `src/proxy.ts` does not enforce `Origin`. Org-switch and pending-confirmation cookies set `sameSite: "lax"` (`src/modules/organizations/actions.ts`, `src/modules/auth/pending-confirmation-cookie.ts`). Supabase session cookie flags are set by the Auth library.
- **Impact:** `SameSite=Lax` blocks typical cross-site POST cookie attachment. A future cookie change to `None`, or a GET mutation, would reopen this. `AGENTS.md` asks for CSRF on mutating endpoints.

### Finding S8 — Older security-definer functions pin `search_path` to `public`

- **Severity:** Low
- **Status:** Confirmed pattern. No exploit was demonstrated.
- **Where:** `auth_user_role_in_org` in `20260819000002_fix_organization_members_rls.sql` uses `SET search_path = public`. Newer helpers such as `organization_entitlement_allows_access` use `pg_catalog, pg_temp`.
- **Impact:** Search-path injection against definer functions if an attacker can create objects in `public`. On Supabase that is usually limited to privileged roles.

### Finding S9 — AI tool audit log omits the input schema

- **Severity:** Low
- **Status:** Confirmed
- **Where:** `logToolOutcome` in `src/modules/ai/tools/execute.ts` logs organization id, user id, tool name, and outcome. It does not log raw arguments. `AGENTS.md` also asks for the input schema identifier. `ai_tool_actions` stores the write-tool payload for the tools that use that table.
- **Impact:** Forensics after a bad autonomous fact write are weaker than the project rule requires. The choice not to log raw message bodies is the correct PII tradeoff.

### Finding S10 — Lead deletion is permanent

- **Severity:** Medium for a commercial privacy program. Low as an isolation bug.
- **Where:** `deleteLead` in `src/modules/leads/actions.ts` calls `.delete()`. `organizations.deleted_at` is the only soft-delete column identified.
- **Impact:** A mistaken delete cannot be restored from the application. There is also no export, which leaves a UAE customer without a self-serve answer to an access or deletion request.

### Controls that hold

- Entitlement tables revoke `anon` and `authenticated` (`20261202134220_organization_entitlements.sql`).
- Platform admin identity is a row in `platform_admins`, checked with the service role after `getUser()`. It is not read from user metadata (`src/modules/platform-admin/require-platform-admin.ts`).
- `bootstrap_first_platform_admin` is granted to `service_role` only.
- Drain routes compare `Authorization: Bearer <CRON_SECRET>` with a timing-safe compare (`src/app/api/v1/internal/ai-jobs/drain/route.ts`). A missing secret fails closed.
- Webhook ingest verifies the signature before tenant persistence (`src/modules/channels/ingest.ts`). A suspended organization is acknowledged with success and not persisted, so the provider stops retrying. Delivery jobs for a suspended organization fail closed.
- Pending-confirmation cookies are HMAC’d with `PENDING_CONFIRMATION_SECRET`. Production code refuses to fall back to the service-role key (`src/modules/auth/pending-confirmation-cookie.ts`).
- A previous tenant-isolation package exists at `docs/TENANT_ISOLATION_SECURITY_AUDIT.md` and `src/modules/tenant-isolation/`. This audit re-checked the enforcement points above. It did not re-run that package.

## 6. AI engine assessment

### Message lifecycle

External inbound:

1. Provider calls `POST /api/v1/channels/accounts/:channelAccountId/webhook`.
2. `ingestChannelWebhook` verifies the signature, checks the destination, checks entitlement, and calls `persist_channel_inbound`.
3. That RPC stores the identity, a stub lead when nobody matches, the conversation, and the inbound message. Duplicate provider message ids are unique.
4. `enqueueAiExecutionJob` inserts `ai_execution_jobs` with a unique `(organization_id, inbound_message_id)`.
5. `scheduleAiJobProcessing` runs `processDueAiJobs` and a delivery drain in `after()`.

Operator inbound (the in-app composer) uses `triggerAiAfterInboundMessage` (`src/modules/ai/trigger.ts`). That path swallows enqueue failures after the human message is saved. Channel ingest does not swallow them. A failed operator enqueue means the customer message sits with no AI reply until something else retries it. Nothing else retries it unless a later drain sees a job, and no job was inserted.

Worker:

1. `claim_ai_execution_jobs` locks due rows and reclaims `processing` rows older than 90 seconds.
2. `loadTrustedJobScope` checks that the conversation and the inbound message belong to the job’s organization. Channel jobs must be `author_type = customer` with no user id. Operator jobs must be `author_type = human`.
3. `processConversationMessage` (`src/modules/ai/service.ts`) checks entitlement, loads the conversation and the last 20 messages, and runs `decideAiAction`.

`decideAiAction` (`src/modules/ai/decisions.ts`) is deterministic. A closed conversation, a paused AI flag, an existing reply, or a latest outbound message skips the model. `requires_human` escalates. Otherwise the turn may call the model.

Model turn:

1. `createAiProvider()`.
2. `buildAiContext` loads the sales profile, lead, last five follow-ups, appointments, and activities.
3. `assessRealEstateDomain` makes a small JSON classification call. A refusal uses a fixed string and does not call the sales model again.
4. The sales model sees `SALES_AGENT_PROMPT_V3` as the system prompt and a user message that labels company profile as trusted and CRM JSON as untrusted (`buildSalesAgentUserMessage` in `src/modules/ai/prompts.ts`). Customer text is not concatenated into the system prompt. It is still sent to the model inside the JSON.
5. The tool loop stops at `AI_MAX_TOOL_CALLS` (2).
6. The reply is Zod-checked and inserted with `in_reply_to_message_id`. A unique conflict means the job completes instead of sending a second reply.
7. External channels enqueue a delivery job and `processDueChannelDeliveryJobs` runs before advisory analysis.
8. Advisory analysis, recommendation policy, and execution run afterward. Their failures are logged and do not change a successful reply.

Pause, resume, and escalate are human endpoints (`src/modules/ai/handoff.ts`). The model cannot resume itself.

Manual `POST .../ai/process` runs the same orchestrator with an operator principal.

Cron `GET` or `POST /api/v1/internal/ai-jobs/drain` drains AI jobs and deliveries for retries and missed `after()` calls.

### Tools

| Tool | Effect | Human gate |
| --- | --- | --- |
| `get_lead_context`, `get_conversation_history`, `get_lead_appointments`, `get_lead_follow_ups` | Read the current lead and conversation. The model cannot pass an organization id | No |
| `record_customer_facts` | Writes allowlisted facts and empty contact fields | No. Autonomous |
| `create_follow_up` | Inserts a pending task | No. Autonomous |
| `create_appointment` | Inserts `ai_tool_actions` status `pending`, 24 hour TTL | Yes. Approve route creates the appointment |

`runAiToolCall` validates input and output with Zod. Unknown tools return a soft error so the model can continue. Tenant ids come from `AiToolContext` built in `service.ts`, not from model arguments. `trust: human_approval` is not enforced by the runner. The appointment tool implements the gate itself. A new write tool that forgets to do that would run immediately.

There is no `update_lead` tool and no tool that sends a message. The reply is the orchestrator’s insert, not a tool.

### Limits

| Control | Value | Enforced |
| --- | --- | --- |
| Model | `OPENAI_MODEL` or `gpt-4o-mini` | Yes, if OpenAI is selected |
| Sales timeout | `AI_TIMEOUT_MS` or 15000 ms | One `fetch`. No provider retry |
| Sales max tokens | `AI_MAX_OUTPUT_TOKENS` or 400 | Yes |
| Job attempts | 3, delay `5 * attempt` seconds | Yes |
| Context | 20 messages | Yes |
| Per-tenant spend | None found | No |

Token counts are logged. They do not stop a tenant.

### Deterministic versus probabilistic

Deterministic: eligibility, entitlement, tool schemas, idempotent inserts, recommendation policy, appointment approval, handoff flags.

Probabilistic: domain classification, the sales reply, which autonomous tool the model calls, and the advisory analysis. Prompt rules tell the model not to invent prices or claim an appointment is booked. Those rules are not a second deterministic checker on the outgoing sentence. A customer can still be told something the sales profile does not contain if the model ignores the instruction.

### Suitability for real customers

The pipeline is carefully bounded for a pilot where a human watches the AI Action Center and the conversation. It is not suitable as an unattended salesperson:

- Facts and follow-ups are written because the model said the customer stated them.
- Two tool calls can drop a fact or a follow-up on a longer turn.
- There is no budget.
- Operator enqueue failures are silent.
- Production provider selection was not verified.
- There is no eval suite against a live model. Tests inject a mock provider.

## 7. CRM workflow assessment

### Lead

A member creates a lead through the UI or `POST /leads`. Status is an enum on the row (`new` through `converted`) and changes only when a person updates it. Qualification status (`not_started`, `qualifying`, `qualified`) is computed from budget, timeline, location, and a contact field (`src/modules/leads/qualification.ts`). The comment in that file states status is never stored and never accepted from the model. The overview screen labels the derived statuses as the pipeline. The stored pipeline and the derived qualification can disagree, and the UI emphasizes the derived one.

Channel ingest creates a stub lead named along the lines of an unknown customer when no phone or email match exists (`src/modules/channels/match.ts`). Email, WhatsApp, and SMS can match a lead’s email or phone. Telegram returns false from `leadMatchesNormalizedAddress` and will not attach by address. A person can attach an identity later through `attach_channel_identity_lead`.

Deleting a lead is a hard delete and removes dependent rows that cascade.

### Conversation

In-app conversations are created by a member and linked to a lead. External conversations are unique per open `(organization_id, lead_id, channel_identity_id)`. Messages have direction and author type. AI replies reference the inbound message they answer.

### Follow-up

Create, edit, complete, and cancel are real. The queue treats pending rows with `due_at < now` as overdue. No scheduler reads that condition and contacts the lead. The AI tool and the recommendation executor can insert the same kind of task. Completing a follow-up writes an activity. It does not send WhatsApp, email, or SMS.

### Appointment

Create, edit, complete, and cancel are real rows with start, optional end, and location. The AI path records a pending action. Approval calls `createAppointment`. Rejection does not. Nothing writes to Google Calendar, Outlook, or a UAE portal.

### Consistency gaps

- Two status systems, as above.
- Stub leads accumulate for every unmatched inbound chat.
- Activities are an append-only timeline and are the real history. The Activity nav item is not that timeline.
- Tenant ownership on these tables is present: `organization_id` is required, foreign keys are explicit, and RLS includes the entitlement predicate after `20261203131726_organization_entitlement_rls.sql`.

## 8. Channel integration matrix

Shared path: signed webhook → `ingest.ts` → `persist_channel_inbound` → AI job → outbound message → `channel_delivery_jobs` → adapter `send`. The worker allows 3 attempts. Success sets `channel_message_refs.delivery_status` to `sent`. The enum includes `delivered`, and no inbound receipt handler was found that sets it. Failures store an error code. Suspended tenants do not send.

Tests use injected `fetch` and a mocked Supabase client (`src/modules/channels/delivery/worker.test.ts` and the per-adapter tests). `PROJECT_STATUS.md` states there are no live Meta, Resend, or Telnyx tests. That matches the tree. No Playwright or end-to-end suite exists.

| Question | WhatsApp | Email (Resend) | SMS (Telnyx) | Telegram |
| --- | --- | --- | --- | --- |
| Code path | Yes. `adapters/whatsapp/` | Yes. `adapters/email/` | Yes. `adapters/sms/` | Yes. `adapters/telegram/` |
| Live provider in production | Not verified | Not verified | Not verified | Not verified |
| Inbound | Yes, after `X-Hub-Signature-256` HMAC of the raw body with the app secret | Yes. Svix signature, then a second GET to the Receiving API for plain text. HTML-only is ignored | Yes. Ed25519 over timestamp and raw body, 300 second skew | Yes. `X-Telegram-Bot-Api-Secret-Token` compared with the stored secret, which is not the bot token |
| Outbound | `POST` Graph `/{phone-number-id}/messages` with `type: "text"` | `POST /emails` with `Idempotency-Key` set to the internal message id | `POST /v2/messages` text | `sendMessage` |
| Credentials | Per account in `channel_account_secrets`. Not in env | Same. `RESEND_API_KEY` in `.env.example` is documented as unused | Same. `TELNYX_API_KEY` is documented as unused | Same. Bot token in the secrets table. `setWebhook` is an owner/admin action |
| Retries | Worker, 3 attempts | Same | Same | Same |
| Provider idempotency | No. `idempotencyKey` is discarded in `whatsapp/delivery.ts`. A lost HTTP 200 can duplicate the send | Yes, Resend idempotency header | No. Documented in the adapter | No |
| Status | `queued`, `sent`, `failed` | Same | Same | Same |
| Signature verified before work | Yes | Yes | Yes | Yes |
| Automated test | Mock HTTP | Mock HTTP | Mock HTTP | Mock HTTP |

WhatsApp-specific commercial gap: the adapter only sends session text. Meta requires an approved template for business-initiated messages outside the customer-care window. ZEUS has no template sender. A follow-up the next day, or any first message the company starts, will fail at Meta even though the ZEUS job may retry and then mark itself failed. Replies inside an open customer window can succeed. That behavior is a property of the Cloud API, and this codebase has no branch that handles it.

A `test` channel exists for loopback delivery. It is not a customer channel.

## 9. Platform admin and billing assessment

### What works

Platform admin is a separate console under `/admin`.

- Bootstrap compares the signed-in confirmed email with `PLATFORM_ADMIN_BOOTSTRAP_EMAIL` and calls `bootstrap_first_platform_admin`. The production variable exists. Whether it has been consumed is **not verified**.
- The directory lists organizations and member counts from SQL (`lookup_organization_member_counts`).
- The detail page shows entitlement state and members.
- Suspend, reactivate, grant, and revoke call `mutate_organization_entitlement` and write `organization_entitlement_events`.
- The audit page lists those events and `platform_admin_events`.
- Access is allowed only when the organization is not soft-deleted, entitlement status is `active`, and `access_source` is `pilot_free`, `manual_grant`, `trial`, or `paid` (`organizationEntitlementAllowsAccess`).

The free-access migration states the product rule in its header: ZEUS is free, there is no organization cap, and there is no subscription, payment, trial enforcement, or automatic expiration. `expires_at` is an argument the helper ignores. New signups receive active free access inside the database trigger when signup is allowed.

### What does not exist

- No `stripe` usage in application code. The only match is a contract test that the free-access migration must not mention Stripe.
- No checkout, customer portal, invoice, dunning, cancellation, or renewal.
- `trial` and `paid` are labels the admin helper will honor if a row is written that way. No code writes them from a payment event.
- An expired subscription cannot be represented operationally, because nothing transitions status to `expired` and `expires_at` is not read.

Billing infrastructure in this repository is an access flag plus an audit log. It is not payments.

The admin home page is stale and tells the operator that organizations and the audit log are future work. The routes `/admin/organizations` and `/admin/audit` are implemented.

## 10. Database and migration assessment

35 migrations under `supabase/migrations/`, applied in lexical filename order:

1. `20260819000001_foundation.sql` — organizations, profiles, organization_members
2. `20260819000002_fix_organization_members_rls.sql`
3. `20260819000003_leads.sql`
4. `20260820000001_lead_activities.sql`
5. `20260820000002_conversations.sql`
6. `20260820000003_lead_follow_ups.sql`
7. `20260820000004_appointments.sql`
8. `20260820000005_lead_activity_types.sql`
9. `20260820000006_ai_message_authorship.sql`
10. `20260822000001_ai_execution_jobs.sql`
11. `20260822000002_ai_tool_actions.sql`
12. `20260822000003_ai_sales_analyses.sql`
13. `20260822000004_ai_sales_recommendations.sql`
14. `20260827000001_channel_enums.sql`
15. `20260827000002_channel_substrate.sql`
16. `20260827000003_channel_reliability.sql`
17. `20260827000004_external_channel_generalization.sql`
18. `20260827000005_whatsapp_channel.sql`
19. `20260827000006_email_channel.sql`
20. `20260828000001_sms_channel.sql`
21. `20260830000001_channel_account_lifecycle_rls.sql`
22. `20260830000002_channel_identity_attach.sql`
23. `20260831000001_organization_sales_profiles.sql`
24. `20260909000001_telegram_channel.sql`
25. `20260912000001_lead_qualification_facts.sql`
26. `20261129000001_organization_members_profile_fkey.sql`
27. `20261201000001_company_onboarding.sql`
28. `20261202000001_signup_resend_rate_limits.sql`
29. `20261202134220_organization_entitlements.sql`
30. `20261202144205_free_access_no_organization_cap.sql`
31. `20261202161821_platform_admin_bootstrap.sql`
32. `20261203120000_lookup_auth_user_emails.sql`
33. `20261203130000_lookup_organization_member_counts.sql`
34. `20261203131726_organization_entitlement_rls.sql`
35. `20261204141118_reject_reactivate_soft_deleted_organization.sql`

Tenant tables carry `organization_id` with a foreign key. Channel refs and jobs use composite `(id, organization_id)` foreign keys. Indexes exist on the foreign keys that were inspected in the foundation, leads, and channel substrate migrations. A full index review of every later migration was not repeated line by line.

`organization_entitlement_events.organization_id` has no foreign key on purpose, so the audit row survives organization removal. That is documented in `20261202134220_organization_entitlements.sql`.

RLS is enabled on tenant tables and on entitlement tables. Entitlement tables have no member policies and grants are limited to `service_role`. `channel_account_secrets` has RLS and no member policies.

Triggers maintain `updated_at`. Event tables are append-only. `enforce_channel_identity_lead_same_org` keeps an identity and its lead in one organization.

### Risks

- Dates on filenames are version numbers, not apply dates. A new file inserted with an earlier timestamp than its dependency breaks a fresh database. Pull request #39 exists specifically to align a migration filename with production. That history means production migration identity has already drifted once. Whether the hosted database now matches this 35-file list is **not verified**. This audit did not connect to Supabase and did not run migrations.
- `20261203131726_organization_entitlement_rls.sql` drops and recreates a large set of policies. A partial apply would leave a mix of old and new policies. CI applies the chain on empty PostgreSQL 15 and succeeded for this commit. That does not prove production was migrated the same way.
- `persist_channel_inbound` was introduced for the test channel and then replaced for all non-in-app channels in `20260827000004_external_channel_generalization.sql`. Fresh installs see the later function. A database paused between those two versions would not.
- Leads, messages, and activities have no retention job. Signup resend rate-limit rows have retention logic. Customer PII does not.
- Soft delete applies to organizations. Leads are hard-deleted. `AGENTS.md` prefers soft delete for user-created records.

## 11. Testing and CI assessment

### What is in the tree

The workspace search found 251 files matching `*.test.ts` or `*.test.tsx` under the repository. They are co-located with modules and route handlers. 41 `route.test.ts` files sit next to 43 `route.ts` handlers. Members and health have no co-located route test.

The tests mock Supabase and `fetch`. They check handler behavior, Zod rejection, tenant-id stripping, tool loops, and adapter signatures. They do not prove a real Postgres policy or a real provider.

Two Vitest suites skip unless `DATABASE_URL` is set: `src/modules/entitlements/organization-entitlements.integration.test.ts` and `src/modules/auth/signup-resend-rate-limit.integration.test.ts`.

SQL suites under `supabase/tests/` cover platform-admin bootstrap, auth email lookup, member counts, entitlement behavior, and entitlement RLS. `supabase/tests/signup_resend_rate_limits.sql` exists and is not a job in the workflow.

### What CI ran on this commit

Workflow: `.github/workflows/platform-admin-bootstrap-pg15.yml`  
Run: [48322416425](https://github.com/devdeib/Ai-Engine/actions/runs/48322416425)  
Event: push to `main`  
Started: 9 December 2026, 17:19 (Asia/Riyadh)  
Conclusion: success, about one minute.

| Job | Result |
| --- | --- |
| Execute bootstrap migration on PostgreSQL 15 | success |
| Execute auth email lookup on PostgreSQL 15 | success |
| Execute organization member counts on PostgreSQL 15 | success |
| Execute organization entitlement RLS on PostgreSQL 15 | success |
| Execute organization entitlements on PostgreSQL 15 | success |

The workflow does not run `npm test`, `npm run type-check`, `npm run lint`, or `npm run build`. `package.json` defines those scripts. Nothing in `.github` references Vitest, ESLint, or `tsc`.

### What this audit ran

Vitest, `tsc`, and ESLint were not executed. `node_modules` is not installed, and the audit rules forbid installing dependencies. Their pass or fail state on this commit is **not verified** by this audit.

Vercel reports the production deployment of this SHA as `READY`. That is evidence that `next build` succeeded on Vercel. It is not evidence that the unit tests passed.

### Regressions that can ship

- A broken lead handler test can merge, because GitHub Actions will stay green.
- A TypeScript error that Vercel’s build happens to reject will be caught at deploy. A test-only assertion will not.
- Channel signature bugs are only caught if someone runs Vitest locally.
- Signup resend SQL is outside CI.
- There is no browser test of signup, channel connect, or an AI reply.

## 12. Production readiness assessment

### Verified from Vercel

Project `ai-engine`, id `prj_jfLz2KDuiUvLmJ5A0pvOBkqAH8ZL`, team `team_jVrY91yBjm8GEp1Zg2GPUjTT`, framework Next.js, Node 24.x.

Latest production deployment `dpl_9jRKtf7d3xdhgjzVnBT35abjGvBN` is `READY`, created 9 December 2026, 17:19 (Asia/Riyadh), commit `823cffca4baaf45aef26828d15cad422b926480d`.

Domains: `www.zeusengine.co` verified and serving production. `zeusengine.co` verified and redirects to `www` with HTTP 308. `ai-engine-ecru.vercel.app` is also verified.

Deployment protection: password protection is off. SSO protection is `all_except_custom_domains`. The custom domain is therefore publicly reachable. The `*.vercel.app` URLs require team SSO.

Production environment variable **names** present, values not decrypted:

| Name | Targets | Notes |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | production, preview | encrypted |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | production, preview | encrypted |
| `SUPABASE_SERVICE_ROLE_KEY` | production, preview | encrypted, Vercel `readable-secret` warning |
| `NEXT_PUBLIC_APP_URL` | production, preview | encrypted. A separate preview value on branch `cursor/zeus-signup-email-verification-d6b4` points at that branch’s alias |
| `OPENAI_API_KEY` | production, preview | sensitive |
| `AI_PROVIDER` | production, preview | encrypted. Value not verified |
| `CRON_SECRET` | production, preview | sensitive |
| `ALLOW_PUBLIC_SIGNUP` | production | sensitive. Value not verified. The same name is plaintext `true` on the preview branch above |
| `PENDING_CONFIRMATION_SECRET` | production | sensitive |
| `PLATFORM_ADMIN_BOOTSTRAP_EMAIL` | production | encrypted |

Not present as names: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `OPENAI_MODEL`, `AI_TIMEOUT_MS`, `AI_MAX_OUTPUT_TOKENS`. Those fall back to code defaults or are unused.

`hiddenProductionEnvCount` was 0, so the list above is the production set the API returned.

### Not verified

- Supabase project ref, Auth settings (confirm email, redirect URLs, JWT expiry), backups, PITR, and whether every migration has been applied.
- That an external scheduler calls `/api/v1/internal/ai-jobs/drain` every minute. `CRON_SECRET` exists. `docs/pilot-drain-scheduler.md` says Vercel Hobby cron cannot do this and names cron-job.org as an example. No scheduler account was inspected.
- Runtime error rate, Web Analytics, and firewall rules. No monitoring SDK is in the repo. Vercel runtime logs were not pulled, because they can contain customer content.
- Database backup restore has no documented runbook in `docs/`.
- Rate limiting at the edge.
- Legal pages: privacy notice, PDPL contact, terms, and a data-processing agreement are not in the application.
- `next.config.ts` only sets `allowedDevOrigins`. No security headers were found there.

### Operations

Logging is JSON on stdout in production (`src/lib/logger.ts`). That is visible in Vercel logs if someone is watching. There is no paging, no error budget, and no incident document.

Deploys follow `main`. Several production deployments on 9 December 2026 were created minutes apart as admin features merged. There is no staging environment name in the project payload that was read. Preview deployments exist as a Vercel target. Rollback candidates exist on the two newest production deployments.

Health is a static JSON response. It will stay `ok` when Supabase or OpenAI is down.

## 13. Commercial launch readiness

Walkthrough for the first UAE real-estate company.

| Step | Can they do it? | Blocker |
| --- | --- | --- |
| Find ZEUS and understand the offer | No | `/` sends visitors to login. No pricing page |
| Sign up a company | Only if both signup switches are on | Production switch value not verified. There is no sales-assisted “create this customer” screen. The provisioning RPC is not exposed in the admin UI |
| Confirm email and set a password | Yes, if Supabase email and the `/auth/confirm` redirect are configured | Supabase Auth email templates were not verified |
| Invite agents | No | No invite UI. A second user must be created outside the product |
| Configure the company sales profile | Yes | Empty profile makes the model refuse to invent an offering, which is correct and easy to miss |
| Add properties | No | Placeholder page |
| Connect WhatsApp | The form exists | Meta business verification, a phone number, and permanent token are outside ZEUS. Templates are unimplemented. Credentials land in plaintext |
| Receive a customer WhatsApp message | The code path exists | Not verified against Meta from this audit |
| AI qualifies the lead | The code path exists | Depends on `AI_PROVIDER`, the key, and `after()`. Facts are written without approval |
| Agent sees the conversation | Yes | — |
| Follow up tomorrow on WhatsApp | No | Follow-ups do not send, and WhatsApp text outside the care window needs a template |
| Book a viewing | A row can be created after approval | No calendar invite to the customer |
| Platform admin suspends a bad tenant | Yes | — |
| Charge a subscription | No | No payment provider |
| Customer asks for their data or deletion | No | Settings says export and deletion are unavailable. Lead delete is manual and permanent |
| Something breaks at 9pm | Weak | Logs only. No on-call story. Drain scheduler not verified |

A white-glove pilot can still be done: one company, signup performed by the operator, one channel the operator has already approved, a human reading every AI reply, and no promise of billing or unattended follow-up. That is a services engagement on top of the software. It is not a launch.

## 14. Confirmed bugs and risks

| ID | Issue | Evidence | Launch effect |
| --- | --- | --- | --- |
| B1 | Admin home describes the directory and audit log as future work | `src/app/admin/(console)/(shell)/page.tsx` | Operators miss tools that exist. Low severity, confirmed |
| B2 | Overview “Qualified” and “Qualifying” count at most 20 leads | `overview-dashboard.tsx` loads `limit=20` and reduces that array. Total leads uses `meta.count` | Wrong dashboard once a tenant has more than 20 leads. Confirmed in code |
| B3 | Operator AI enqueue failures are swallowed | `trigger.ts` catch logs and returns | In-app inbound messages can sit without a job. Confirmed |
| B4 | `AI_PROVIDER=mock` works in production | `providers/index.ts` | Canned customer replies if the env value is mock. Code confirmed. Production value not verified |
| B5 | WhatsApp and SMS and Telegram retries can duplicate a send | Adapters void `idempotencyKey`. Email does not | Customer receives two messages. Confirmed design |
| B6 | WhatsApp send is session text only | `whatsapp/delivery.ts` body `type: "text"` | Business-initiated and next-day messages fail at the provider. Confirmed limitation |
| B7 | Telegram identities do not match leads by address | `leadMatchesNormalizedAddress` returns false for telegram | Duplicate stub leads. Confirmed |
| B8 | Members can execute claim RPCs | Grants in the AI and channel migrations | Queue disruption inside the tenant. Confirmed |
| B9 | Admins can change membership rows through the Data API | UPDATE policy on `organization_members` | Privilege change without an app audit. Confirmed policy |
| B10 | Health version string is `1.0.0-phase1` | `src/app/api/v1/health/route.ts` | Misleading operations signal. Confirmed |
| B11 | CI does not run the test suite that the repository contains | Workflow file versus 251 test files | Regressions merge. Confirmed |
| B12 | Service-role key stored as a readable config variable | Vercel `securityIssues` | Broader staff access to a bypass-RLS key. Confirmed metadata |
| B13 | Migration history has already needed a production filename alignment | Pull request #39 | Risk that hosted schema and git diverge. Historical. Current hosted schema not verified |

## 15. Missing features

These are absent, not partial:

- Subscription billing, checkout, trials that expire, invoices, and failed-payment handling.
- Property inventory and lead-to-property matching.
- Analytics beyond a 20-row client reduction.
- A global activity feed.
- Team invites and role management UI.
- Password reset request UI.
- Marketing site, pricing, terms, and privacy notice.
- Data export, account deletion, and organization transfer.
- WhatsApp templates, media, and delivery receipts.
- Email HTML and attachments.
- Calendar sync.
- A follow-up sender.
- Per-tenant AI budgets and usage billing.
- Human approval for fact extraction.
- Error monitoring, status page, and an incident process.
- Edge rate limiting and an explicit CSRF check.
- Application-level encryption of channel secrets.
- End-to-end tests against a real provider.
- Arabic or RTL UI. No locale switch was found. The sales prompt tells the model to sound like a WhatsApp rep, in English instructions. UAE brokers will receive Arabic messages. The model may answer in Arabic because it is a general model. That behavior is probabilistic and untested.

## 16. Prioritized remediation roadmap

Order is the sequence to do the work. Do not start a public launch in parallel with P0.

### P0 — Before any real customer conversation

| Item | Why | Depends on | Risk if delayed | Verify |
| --- | --- | --- | --- | --- |
| P0.1 Confirm `AI_PROVIDER=openai` in production and reject `mock` when `VERCEL_ENV` is production or preview | A mock provider would talk to customers | None | Scripted or empty replies | Read the variable in the dashboard. Add a unit test that production-like runtime plus `AI_PROVIDER=mock` throws. Deploy and send one inbound message in a test tenant |
| P0.2 Confirm the one-minute drain caller and alert if it stops | Retries and lease reclaim depend on it. `after()` covers the happy path only | `CRON_SECRET` already set | Failed sends and AI jobs stay locked until the next inbound | Call the drain with a wrong secret (expect 401) and the right secret from the scheduler host. Watch one forced retry |
| P0.3 Put the service-role key in a sensitive variable and rotate it | Vercel marks the current variable readable | Maintenance window | Staff or a leaked dashboard session bypasses RLS | Vercel security issue clears. Old key revoked in Supabase. App still serves `/api/v1/health` and an authenticated read |
| P0.4 Revoke `EXECUTE` on `claim_ai_execution_jobs` and `claim_channel_delivery_jobs` from `authenticated` | Members can disturb the queue | Worker must keep using service role | Delayed replies | SQL test: authenticated call fails; service-role claim still works. Re-run the entitlement RLS CI job |
| P0.5 Run Vitest, `tsc`, and ESLint on this commit and put them in the pull-request workflow | The suite is the only proof of channel signatures and tenant filters, and CI does not run it | Node 20+ as in `package.json` | The next merge breaks ingest | CI green on a pull request that includes this commit’s tree. Publish the command log |
| P0.6 Operator runbook for one pilot tenant: sales profile, one channel, a human on the AI Action Center, suspend procedure | The product will not explain itself | P0.1 and P0.2 | The pilot discovers gaps in front of a buyer | One scripted WhatsApp or Telegram conversation recorded, including pause and an appointment approval |

### P1 — Before a public commercial launch

| Item | Why | Depends on | Risk if delayed | Verify |
| --- | --- | --- | --- | --- |
| P1.1 Billing: create a subscription, take a payment, and turn access off when it fails or ends | The entitlement columns already allow `trial` and `paid`, and nothing fills them | P0 stable | Free forever, or a hand-edited row that never expires | Provider webhook test. Suspend on failed payment. RLS test that an expired row hides leads |
| P1.2 Enforce `expires_at` in `organizationEntitlementAllowsAccess` and in `organization_entitlement_allows_access` | The column exists and is ignored | P1.1 | Paid access never ends | SQL cases in `supabase/tests/organization_entitlements/` |
| P1.3 WhatsApp templates and a 24-hour window check | UAE follow-up is WhatsApp | Meta template approval, which is outside the repo | Next-day messages fail | Send inside the window and a template outside it, on a test number |
| P1.4 Either execute follow-ups through the channel worker or stop the UI from implying they contact the lead | The queue looks operational | P1.3 for WhatsApp | Agents trust a task list that never speaks | A due follow-up creates one delivery job, idempotent on the follow-up id |
| P1.5 Team invites | A brokerage is not one login | Supabase invite email | Password sharing | Invite, accept, member row, RLS isolation from a second org |
| P1.6 Human confirmation or a server-side quote check before `record_customer_facts` writes | The model currently writes facts by itself | None | Wrong budget or phone on the lead | Tool test: fact text must appear in the latest inbound body |
| P1.7 Per-tenant token ceiling | Cost and abuse | P0.1 | One tenant or one prompt injection runs the bill | Ceiling rejects the provider call and pauses AI |
| P1.8 Privacy notice, export, and a supported deletion path | Customer PII and UAE expectations. Settings already admits the gap | Legal copy | Cannot answer a data request | Export contains one tenant only. Delete removes or tombstones leads and messages |
| P1.9 Encrypt channel secrets | Plaintext tokens in Postgres | A key not stored in the same row | Backup leak equals a Meta and Telnyx compromise | Read of the column without the app key is not a usable token. Rotation still works |
| P1.10 Restrict `organization_members` updates to safe columns | Admins can rewrite roles through PostgREST | None | Silent privilege change | SQL test: role change via authenticated JWT fails; application path still works |
| P1.11 Error monitoring and a drain alert | Logs on stdout are not an on-call system | Vendor account | Outages found by the customer | A thrown API error appears in the tracker. A missed cron pages |
| P1.12 Fix overview counts | Qualified metric is a 20-row sample | None | Bad decisions from the home page | Fixture with 21 leads shows the full qualified count |
| P1.13 Property records, even if manual | The product is for real estate and the properties page is a placeholder | None | The agent cannot name an actual listing unless it is pasted into the sales profile | CRUD test plus tenant isolation test |
| P1.14 Replace the admin home copy and retire `PROJECT_STATUS.md` as an inventory | Both mislead | None | Wasted operator time | Page lists the real sections |

### P2 — After a first paid pilot

| Item | Why | Depends on | Risk if delayed | Verify |
| --- | --- | --- | --- | --- |
| P2.1 Calendar booking | Viewings are the sale | P1.4 optional | Agents copy times by hand | External event id stored on the appointment |
| P2.2 Analytics from SQL, not the first page | The home page is a sample | None | No funnel | Counts match a SQL fixture |
| P2.3 Global activity from `lead_activities` | The nav item is a placeholder. The table is real | None | Agents hunt per lead | Page lists the tenant’s events only |
| P2.4 Delivery receipts | Status stops at `sent` | Provider webhooks | False confidence | Status moves to `delivered` once |
| P2.5 Arabic UI and a fixed reply language per organization | Buyers write Arabic | Copy and prompt work | Inconsistent tone | Fixture conversation in Arabic stays on-policy |
| P2.6 Move claim and entitlement helpers fully onto `search_path = pg_catalog, pg_temp` | Hardening | None | Low until `public` is writable by an attacker | Migration review |
| P2.7 Origin checks on cookie-authenticated mutations | Defense behind `SameSite=Lax` | None | Low with current cookies | Browser test from another site |
| P2.8 Webhook rate limits | Cost control next to the token ceiling | P1.7 | Noisy tenant or attacker | Excess calls return 429 and do not call OpenAI |

### P3 — Later

| Item | Why | Depends on | Risk if delayed | Verify |
| --- | --- | --- | --- | --- |
| P3.1 Marketing site | Acquisition | Brand | None for a sales-led pilot | Public URL does not redirect straight to login |
| P3.2 MFA | Account takeover of a tenant admin | Auth provider | Account sharing remains the larger hole until invites exist | Enrollment required for owners |
| P3.3 External CRM sync | Some brokerages already have a CRM | P1 | Double entry | One-way export test |
| P3.4 Generated database types | `src/lib/db/types.ts` is manual | Supabase CLI | Type drift | CI diff against the migrated schema |

Suggested implementation order inside P0 is the table order. P1.1 before P1.2. P1.3 before P1.4. P1.6 can proceed beside billing. P1.9 and P1.10 can proceed beside billing. Do not treat a green Vercel deploy as proof of P0.5.

## 17. Final launch readiness verdict

**Controlled pilot only, after the P0 checks. Not ready for real unattended users. Not ready for a limited public launch. Not ready for a commercial launch.**

The strongest parts of the system are the ones a reviewer can actually trace:

- Membership is checked in the application and again with RLS, and entitlement failure removes the workspace.
- The AI model does not receive a database client. Tools are a fixed registry, appointment creation waits for a person, and reply inserts are idempotent.
- Channel webhooks verify a signature before they write, and suspended tenants are dropped without being retried forever.
- Platform suspend, grant, and the audit log are real server actions backed by SQL that CI executed on PostgreSQL 15 for this commit.
- This commit is what production is running, on a verified `www.zeusengine.co`.

The product those pieces sit inside still cannot charge a customer, catalogue a property, invite a colleague, follow up the next day on WhatsApp, or show a correct funnel past 20 leads. `PROJECT_STATUS.md` should not be used to argue otherwise.

## What this audit could not verify

- Vitest, TypeScript, and ESLint results. They were not run. GitHub Actions on this commit did not run them.
- The decrypted values of `AI_PROVIDER`, `ALLOW_PUBLIC_SIGNUP`, `PLATFORM_ADMIN_BOOTSTRAP_EMAIL`, and `NEXT_PUBLIC_APP_URL`.
- That any human has completed platform-admin bootstrap.
- That a scheduler calls the drain route.
- Supabase Auth settings, backups, PITR, the applied migration list, and Data API grants beyond the SQL in git.
- A live WhatsApp, Resend, Telnyx, Telegram, or OpenAI call.
- Vercel Firewall rules and runtime error rates.
- Whether customers are already using `www.zeusengine.co`. Deployment readiness is not usage.

No production data was modified to answer those questions.
