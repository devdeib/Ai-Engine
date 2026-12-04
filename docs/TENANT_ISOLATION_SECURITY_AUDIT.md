# Tenant isolation security audit

Audit date: 3 December 2026  
Repository: `devdeib/Ai-Engine`  
Branch: `audit/tenant-isolation-security`  
Starting commit: `f9c5408aec122719721ea3b9b8a67cad0683fd61` (`main`)

This audit did not query or modify the Production rows for ZEUS TEST COMPANY A or ZEUS TEST COMPANY B. The reported manual smoke test was not repeated against Production.

## 1. Executive summary

Application code scopes tenant reads and writes by an authenticated membership check and an `organization_id` filter. Guessing another tenant's lead, conversation, or message id returns not-found rather than the row. Updates and deletes use the same pair of filters. AI jobs and webhooks take the organization id from a trusted stored row, not from the caller body.

PostgreSQL RLS is a second layer for sessions that use the authenticated role. `organization_entitlement_allows_access(uuid)` is `AND`ed with the existing membership or owner/admin predicate. That behavior was re-run on a local disposable database whose tables are a reduced fixture, not the Production schema and not the two named test companies.

No critical or high cross-tenant data exposure was confirmed in the paths reviewed. The two Low findings were investigated and closed as not confirmed exploitable cross-tenant vulnerabilities. Service-role workers bypass RLS and rely on application-level organization scoping. The null-user readers skip membership only on trusted paths and still filter by `organization_id`. Production RLS for the live test companies was not executed.

## 2. Files and functions inspected

Application gates:

- `src/lib/api/auth.ts` — `getAuthContext`, `getOrgContext`
- `src/modules/organizations/queries.ts` — `requireOrgMembership`, `requireOrgRole`, `getOrganization`
- `src/modules/entitlements/enforce.ts` — `assertOrganizationEntitlement`, `organizationEntitlementAllowsAccess`

Leads:

- `src/modules/leads/queries.ts` — `listLeads`, `getLead`
- `src/modules/leads/actions.ts` — `createLead`, `updateLead`, `deleteLead`
- `src/modules/leads/activities/queries.ts`
- `src/modules/leads/qualification-write.ts`
- `src/app/api/v1/organizations/[organizationId]/leads/route.ts`
- `src/app/api/v1/organizations/[organizationId]/leads/[leadId]/route.ts`
- Lead subroutes for activities, appointments, follow-ups, and qualification facts

Conversations and messages:

- `src/modules/conversations/queries.ts` — `assertConversationInOrg`, `assertLeadInOrg`, `listConversations`, `getConversation`, `listConversationMessages`
- `src/modules/conversations/actions.ts` — `createConversation`, `updateConversation`, `createConversationMessage`
- Conversation and message API routes under `src/app/api/v1/organizations/[organizationId]/conversations/`

Other tenant modules:

- `src/modules/follow-ups/queries.ts`, `src/modules/follow-ups/actions.ts`
- `src/modules/appointments/queries.ts`, `src/modules/appointments/actions.ts`
- `src/modules/organizations/sales-profile.ts`
- `src/modules/channels/accounts.ts`, `src/modules/channels/identities.ts`

AI and workers:

- `src/modules/ai/service.ts` — `processConversationMessage`
- `src/modules/ai/jobs/worker.ts` — `processDueAiJobs`, `loadTrustedJobScope`
- `src/modules/ai/jobs/claim.ts`
- `src/modules/channels/delivery/worker.ts` — `processDueChannelDeliveryJobs`
- `src/modules/channels/ingest.ts` — `ingestChannelWebhook`
- `src/app/api/v1/internal/ai-jobs/drain/route.ts`
- `src/app/api/v1/internal/channel-deliveries/drain/route.ts`
- `src/app/api/v1/channels/accounts/[channelAccountId]/webhook/route.ts`

Database:

- `supabase/migrations/20260819000002_fix_organization_members_rls.sql` — `auth_user_role_in_org`
- `supabase/migrations/20260819000003_leads.sql` through `20260831000001_organization_sales_profiles.sql`
- `supabase/migrations/20261203131726_organization_entitlement_rls.sql` — `organization_entitlement_allows_access` and the replaced policies
- `supabase/tests/organization_entitlement_rls/fixture.sql`
- `supabase/tests/organization_entitlement_rls/assertions.sql`

## 3. Tenant-owned tables inspected

`organizations`, `organization_members`, `organization_sales_profiles`, `leads`, `lead_activities`, `lead_follow_ups`, `appointments`, `conversations`, `messages`, `ai_execution_jobs`, `ai_tool_actions`, `ai_sales_analyses`, `ai_sales_recommendations`, `channel_accounts`, `channel_account_secrets`, `channel_identities`, `channel_message_refs`, `channel_delivery_jobs`, `organization_entitlements`.

`profiles` is personal, keyed by the user id. `channel_account_secrets` has row-level security and no authenticated policy. Entitlement and platform-admin event tables are not granted to authenticated clients.

## 4. API endpoints and server actions inspected

Tenant HTTP routes under `/api/v1/organizations/:organizationId/**` call `getOrgContext`, which authenticates the session, checks membership, checks the role when one is required, and checks entitlement. The organization id is taken from the URL and then verified. A body field named `organization_id` is not used as the authorization grant.

Lead routes: list, create, get, update, delete, activities, appointments, follow-ups, qualification facts.

Conversation routes: list, create, get, status update, messages, and the AI process, pause, resume, escalate, analysis, and recommendation routes.

There is no message update or delete route. `createConversationMessage` inserts only after `assertConversationInOrg`.

Server actions that select a company (`setCurrentOrganizationAction`) refuse an organization the user does not belong to. Domain mutation modules are not Next.js server actions; they are called from the routes above.

Internal drains accept only `CRON_SECRET`. They do not accept a tenant id from the client. Webhook organization id is loaded from the channel account after signature verification.

## 5. RLS policies reviewed

Authenticated policies on the tables in section 3 require `auth_user_role_in_org(...)` and `organization_entitlement_allows_access(...)`. Owner/admin policies keep `IN ('owner', 'admin')` for lead delete, membership changes, channel-account writes, and sales-profile writes. Organization select also requires `deleted_at IS NULL`.

`organization_entitlement_allows_access` is `SECURITY DEFINER`, returns boolean, and is true only when the caller is a member, the company is not soft-deleted, an entitlement row exists, status is `active`, and the source is `pilot_free`, `manual_grant`, `trial`, or `paid`.

`messages` and `lead_activities` have select and insert policies only. Update and delete are absent on purpose.

`service_role` has `BYPASSRLS`. Policies do not apply to the AI drain, channel delivery drain, or webhook ingest client.

## 6. Tests executed and results

### Application-level

Command:

`npx vitest run src/modules/tenant-isolation/cross-tenant.audit.test.ts src/modules/leads/queries.test.ts src/modules/leads/actions.test.ts src/modules/conversations/queries.test.ts src/modules/conversations/actions.test.ts src/modules/organizations/tenant-isolation.test.ts src/modules/ai/jobs/worker.test.ts src/lib/api/auth.test.ts`

Result: 8 files passed, 219 tests passed, 0 failed.

The new file `src/modules/tenant-isolation/cross-tenant.audit.test.ts` uses an in-memory filter. It checks both directions:

- Tenant A list results contain only Tenant A.
- Tenant B list results contain only Tenant B.
- A member of one company is rejected before reading the other company.
- Direct lead, conversation, and message ids from the other company return not-found.
- Cross-tenant lead update, lead delete, and conversation status update do not change the stored row.
- An organization id the user does not belong to is rejected.

These tests do not open a database session and do not prove RLS.

Existing lead, conversation, membership, AI-job, and `getOrgContext` tests in that command cover the same denial classes with mocks. They are the same class of evidence.

### Database-level

Local disposable PostgreSQL 16.15, database `zeus_entitlement_rls_test`, created and dropped in this audit:

- `supabase/tests/organization_entitlement_rls/fixture.sql`
- `supabase/migrations/20261203131726_organization_entitlement_rls.sql`
- `supabase/tests/organization_entitlement_rls/assertions.sql`

Result: passed.

The fixture uses reduced tables and `SET ROLE authenticated` with `request.jwt.claims`. It checks select, insert, update, and delete denial across members, non-members, suspended companies, and a second organization. It is not the Production schema and it does not contain ZEUS TEST COMPANY A or B.

### Static review

Policy SQL and query filters were read from the files in sections 2 and 5. Static review is not a runtime test.

## 7. Findings

### Low — Service-role workers bypass RLS

Follow-up in section 11. No confirmed cross-tenant execution when query filters are honored. The design fact remains: `service_role` does not use RLS. Optional defense in depth is a second comparison of the loaded row's `organization_id`.

### Low — Null user id skips membership on two readers

Follow-up in section 11. No HTTP handler can pass null. A null user still cannot read another company's lead or conversation. The membership skip remains only on trusted ingress after the organization id is already fixed.

### Informational — Messages and activities are append-only at the database

`messages` and `lead_activities` have no update or delete policy for `authenticated`. The conversation module does not implement message update or delete. A cross-tenant message change is not available on the reviewed routes.

No change recommended for isolation. A future update API would need both an `organization_id` filter and a policy.

### Informational — Role helper does not apply the entitlement rule

`auth_user_role_in_org` still returns the caller's role when the company is suspended. Row policies also require `organization_entitlement_allows_access`, so suspended members do not receive lead or conversation rows through those policies. The role value is not another tenant's CRM data.

No isolation change recommended.

### Informational — Production companies were not re-read

The manual smoke test of a lead in ZEUS TEST COMPANY A being absent from ZEUS TEST COMPANY B was not repeated. Doing so would read Production. This audit does not add evidence about those two live rows beyond that reported smoke test.

## 8. Severity

| Severity | Count | Finding |
| --- | --- | --- |
| Critical | 0 | None confirmed |
| High | 0 | None confirmed |
| Medium | 0 | None confirmed |
| Low | 2 | Closed, not confirmed exploitable issues. Residual design notes remain in section 11. |
| Informational | 3 | Original pass only: append-only message and activity policies; role helper; Production rows not re-read |

The informational count of three is the original audit pass. The three notes in section 12.4 are later supplementary observations. They are not a contradictory or additional severity count, and they do not change the findings above.

## 9. Recommended remediation

Do not change policies or worker code in this audit.

1. Leave service-role execution limited to cron and verified webhooks, with `organization_id` on every read and write.
2. Keep `userId: null` off public route handlers.
3. If a later change adds message update or delete, add an `organization_id` filter and an RLS policy together.
4. A full-schema RLS test, still on a disposable database, would cover tables whose Production column sets are wider than the current fixture. That test was not added here because it would duplicate the fixture suite without using Production.

## 10. Production confirmation

Production data was not created, updated, or deleted. Supabase configuration, RLS policies, migrations, environment variables, and Vercel settings were not changed. No migration was applied to Production. The local database `zeus_entitlement_rls_test` was created for the fixture run and dropped afterward. Nothing was merged or deployed.

## 11. Follow-up verification

This section traces the two Low observations. No function behavior was changed.

### 11.1 Service-role organization provenance

AI execution jobs are created in two places:

- Operator inbound: `triggerAiAfterInboundMessage` in `src/modules/ai/trigger.ts`. `createConversationMessage` has already checked membership and `assertConversationInOrg`. The organization id, user id, conversation id, and message id passed to `enqueueAiExecutionJob` come from that verified context. `requested_by_user_id` is the member. `trigger_source` stays `operator`.
- Channel ingress: `enqueueChannelIngressJob` in `src/modules/channels/ingest.ts`. The organization id is the `organization_id` column on the channel account loaded after signature verification. The webhook body does not choose it. `userId` is null, `trigger_source` is `channel_ingress`, and `channel_identity_id` is the identity row created for that account.

`enqueueAiExecutionJob` writes those values onto `ai_execution_jobs`. It does not accept an organization id from the model.

Claim: `claim_ai_execution_jobs` is `SECURITY INVOKER`. The cron drain calls it with the service-role client and a null organization filter, so it may claim jobs for many companies. It does not let the HTTP client name a job. Each claimed row carries its own `organization_id`.

`loadTrustedJobScope` then loads the conversation by `id` and `organization_id`, and the inbound message by `id`, `organization_id`, and `conversation_id`. The message must be inbound, and the author type must match the trigger. `principalFromJob` rejects a channel-ingress job that also carries a user id, and an operator job that carries a channel identity. Only then does `processConversationMessage` run, with the job's organization id.

Channel delivery jobs are inserted by `enqueueChannelDelivery` with the organization id, channel account, identity, and message id already on the outbound message path. `loadTrustedDeliveryScope` loads the message and account with both ids, then compares `message.organization_id`, `account.organization_id`, the outbound ref, and the identity to the job. A mismatch returns `TENANT_ACCESS_DENIED` and does not call the provider.

Inbound webhooks do not take an organization id from the provider payload. `loadActiveChannelAccount` reads the account by the URL id, and the signature adapter must accept the body before ingest uses `account.organization_id`.

The service-role client still applies `.eq("organization_id", ...)`. RLS is not what stops a mismatched id.

`loadTrustedJobScope` does not compare `conversation.organization_id` again after the filtered read. The delivery worker does compare `message.organization_id` to the job. A query client that ignored its own filters could therefore hand the AI worker another company's row. The real Supabase client does not do that. This is not a confirmed vulnerability. It remains an optional extra check.

### 11.2 Null user id call sites

| Call | userId null? | Organization id source | Prior check | External user can choose the organization id? |
| --- | --- | --- | --- | --- |
| `GET/PATCH` lead route `getLead` | No. Passes `user.id` after `getOrgContext`. | Verified URL | Membership and entitlement | No |
| Conversation route `getConversation` | No. Passes `user.id` after `getOrgContext`. | Verified URL | Membership and entitlement | No |
| `processConversationMessage` `getConversation` | Only for `channel_ingress` | Job `organization_id` | Entitlement, then `loadTrustedJobScope` | No |
| `buildAiContext` `getLead` and `getConversation` | Only when the AI turn's user id is null | Same trusted organization id | Called after the conversation load in that turn | No |
| `executeFromRecommendation` | Only when that input user id is null | Caller organization id | Membership when the user id is present; identity comparison after the read | No |
| `loadRecommendationPlanContext` | No. `userId` is `string`. | Caller | Membership inside `getConversation` | No |
| Appointment and handoff request builders | Only if their input user id is null | Recommendation and caller organization id | Organization comparison after the read | No |
| `get_lead_context` tool | Copies `AiToolContext.userId` | Built in `processConversationMessage` from the principal, not the model | Same as the AI turn | No |
| Analysis and recommendation list queries | No. `userId` is `string`, and membership runs first. | Route context | Membership | No |

`getLead(..., null)` and `getConversation(..., null)` still require `organization_id` on the query. A null user cannot read Tenant B's lead by passing Tenant A's organization id.

### 11.3 Follow-up tests

`src/modules/tenant-isolation/worker-scope.audit.test.ts`:

- Matching AI job executes.
- Conversation owned by the other organization is rejected before `processConversationMessage`.
- Inbound message on another conversation is rejected.
- Missing conversation and message are rejected.
- Tenant B ids on a Tenant A job are not executed.
- Channel delivery does not send a message owned by the other organization.
- Channel delivery does not send a missing message.
- Null user id cannot read the other tenant's lead or conversation.
- Null user id can read only the organization id it was given.
- Lead and conversation HTTP handlers pass `user.id` from `getOrgContext`.

Result: 10 tests passed, 0 failed. The earlier cross-tenant file was re-run with them: 17 tests passed, 0 failed.

`npx tsc --noEmit` passed after the tests were adjusted for strict optional indexing.

### 11.4 Disposition

Neither Low item is a confirmed vulnerability.

The service-role finding can be closed, and not an exploitable cross-tenant bug. Keep the note that RLS does not cover those workers, and that `loadTrustedJobScope` does not repeat the organization comparison after the filtered read.

The null-user finding can be closed as an external bypass. HTTP callers cannot use it. It remains safe only while null is limited to channel ingress and the organization id comes from the verified account or job.

## 12. Follow-ups, appointments, sales profiles, channel accounts, and members

This section continues the audit for the remaining organization-owned resources. Application behavior was not changed. Production was not queried or written.

### 12.1 Paths inspected

Follow-ups:

- `src/modules/follow-ups/queries.ts` — `listLeadFollowUps`, `listFollowUps`, `getLeadFollowUp`, `assertFollowUpInOrg`, `assertLeadInOrg`
- `src/modules/follow-ups/actions.ts` — `createLeadFollowUp`, `updateLeadFollowUp`
- `src/modules/follow-ups/schema.ts`
- `src/app/api/v1/organizations/[organizationId]/follow-ups/route.ts`
- `src/app/api/v1/organizations/[organizationId]/follow-ups/[followUpId]/route.ts`
- `src/app/api/v1/organizations/[organizationId]/leads/[leadId]/follow-ups/route.ts`
- `src/modules/ai/actions/write.ts` — `completeFollowUp`, which calls `createLeadFollowUp` with `AiToolContext`

Appointments:

- `src/modules/appointments/queries.ts` — `listLeadAppointments`, `listAppointments`, `getAppointment`, `assertAppointmentInOrg`
- `src/modules/appointments/actions.ts` — `createAppointment`, `updateAppointment`
- `src/modules/appointments/schema.ts`
- `src/app/api/v1/organizations/[organizationId]/appointments/route.ts`
- `src/app/api/v1/organizations/[organizationId]/appointments/[appointmentId]/route.ts`
- `src/app/api/v1/organizations/[organizationId]/leads/[leadId]/appointments/route.ts`

Sales profiles:

- `src/modules/organizations/sales-profile.ts` — `getOrganizationSalesProfile`, `upsertOrganizationSalesProfile`
- `src/modules/organizations/sales-profile-schema.ts`
- `src/app/api/v1/organizations/[organizationId]/sales-profile/route.ts`
- `src/modules/ai/context.ts` — trusted AI read with the turn's user id, which may be null for channel ingress

Channel accounts:

- `src/modules/channels/accounts.ts` — `listChannelAccounts`, `getChannelAccount`, `createChannelAccount` and the per-channel creators, `updateChannelAccountStatus`, `rotateChannelAccountSecrets`
- `src/app/api/v1/organizations/[organizationId]/channel-accounts/route.ts`
- `src/app/api/v1/organizations/[organizationId]/channel-accounts/[channelAccountId]/route.ts`
- Secret rotation and Telegram webhook routes, which use `getOrgContext` with owner/admin
- Service-role secret insert in the create functions, after membership, using the verified `organizationId` and the inserted account id

Members:

- `src/modules/organizations/queries.ts` — `getOrganizationMembers`, `isMemberOfOrg`, `requireOrgRole`
- `src/app/api/v1/organizations/[organizationId]/members/route.ts` — GET only

RLS for these tables is the policy set already reviewed in section 5. Follow-ups and appointments have member select, insert, and update, and no delete policy. Sales profiles and channel accounts keep member select and owner/admin writes. Member select is any member; member insert, update, and delete are owner/admin. All of those policies also call `organization_entitlement_allows_access`.

There is no delete route for follow-ups, appointments, channel accounts, or members. Lifecycle changes are status updates. Cross-tenant delete is therefore not an HTTP operation on these resources.

### 12.2 Answers

A user in organization A cannot list or fetch organization B's follow-ups, appointments, sales profile, channel accounts, or members. Direct ids return not-found and do not change the other row. A non-member is rejected by `requireOrgMembership` before the query. An organization whose entitlement check throws is also rejected there, which is how a suspended or soft-deleted company is stopped on these routes after `getOrgContext` or `requireOrgMembership`.

Agents cannot update channel-account status or the sales profile. Those functions call `requireOrgRole` for owner or admin. The HTTP create and status routes also pass `["owner", "admin"]` to `getOrgContext`. The per-channel `create*ChannelAccount` functions check membership only. That is not an HTTP bypass, because POST goes through the owner/admin route gate before calling them.

Client bodies cannot set `organization_id`. The follow-up, appointment, and sales-profile schemas do not accept it. Create functions write `organization_id` from the verified argument. A follow-up create that includes another organization's id still stores the server organization id.

`createLeadFollowUp` allows `userId` null for the AI tool path. The HTTP follow-up route passes `user.id`. The null path is the same trusted-ingress case already closed in section 11, not a new external bypass.

Channel secret writes use the service-role client only after membership succeeds, and the secret row uses the same organization id as the account insert. Webhook processing still resolves the account after signature verification, as described in section 11.

### 12.3 Tests

`src/modules/tenant-isolation/remaining-resources.audit.test.ts` uses an in-memory filter client and the real domain functions:

- Each organization reads only its own follow-ups, appointments, sales profile, channel accounts, and members.
- A non-member is rejected.
- An entitlement-denied organization is rejected even when a membership row exists.
- Direct ids across organizations return not-found.
- Cross-organization follow-up, appointment, and channel-account updates do not change the stored row.
- An agent cannot pause a channel account or edit the sales profile.
- A client-supplied `organization_id` on follow-up create is ignored.

Result: 6 passed, 0 failed.

`npx vitest run src/modules/tenant-isolation`: 3 files, 23 passed, 0 failed.

`npx tsc --noEmit`: passed.

These tests do not execute PostgreSQL RLS. Section 13 runs the real policy SQL for these five tables on a disposable local database.

### 12.4 Findings

No confirmed vulnerability in these five resources.

| Severity | Finding |
| --- | --- |
| Informational | Follow-ups, appointments, channel accounts, and members have no delete API. Database delete policies are absent for follow-ups, appointments, and channel accounts, and owner/admin-only for members. |
| Informational | Channel create helpers check membership, while the HTTP route checks owner/admin. An in-process caller of the helper could skip the route role check. No route does that. |
| Informational | `createLeadFollowUp` and the sales-profile read accept a null user id for trusted AI context. HTTP routes pass `user.id`. |

No code fix is required for an exploitable cross-tenant path. A later change should keep owner/admin checks on any new in-process channel create caller, and should not add a delete API without an `organization_id` filter and a matching RLS policy.

## 13. Final database-level verification

This run executed PostgreSQL row-level security. It did not use the in-memory application tests from sections 11 and 12. The database was local and disposable. It was dropped after the run. Production and the ZEUS Supabase project were not contacted.

### 13.1 Database and policy source

PostgreSQL version:

`PostgreSQL 16.15 (Ubuntu 16.15-0ubuntu0.24.04.1) on x86_64-pc-linux-gnu, compiled by gcc (Ubuntu 13.3.0-6ubuntu2~24.04.1) 13.3.0, 64-bit`

Database name: `zeus_entitlement_rls_test`. Created with the local `postgres` role and dropped with `DROP DATABASE` after the script passed. Connection variables were set only for that local socket. No application environment file was read.

Script: `supabase/tests/organization_entitlement_rls/run.sh`.

The runner requires exactly one argument:

`./run.sh --confirm-drop-test-schemas`

It refuses to proceed without that argument. `ZEUS_RLS_TEST_CONFIRM` does not authorize a run. Before any destructive fixture SQL, it checks that the database is `zeus_entitlement_rls_test` and that the live endpoint is the approved local socket or loopback address. The results recorded in this section are the earlier disposable run. They are not a new execution of the protected runner.

Policy SQL applied, twice, to confirm the migration is idempotent:

- `supabase/migrations/20261203131726_organization_entitlement_rls.sql`

That file is the policy definition under test. It replaces each tenant policy and defines `organization_entitlement_allows_access(uuid)`. The fixture's `auth_user_role_in_org` body matches `supabase/migrations/20260819000002_fix_organization_members_rls.sql`.

The fixture is a reduced equivalent schema, not a replay of every production migration. Tables contain the columns the policies read: `organization_id`, member `role`, and organization `deleted_at`. Follow-ups, appointments, channel accounts, and sales profiles also have a test-only `marker` column so an update can be observed. The policies do not mention `marker`. `auth.uid()` in the fixture reads `request.jwt.claims.sub`. Sessions use `SET LOCAL ROLE authenticated`.

### 13.2 What the existing suite already covered

`assertions.sql` still ran in this same invocation. It checks the catalog of every replaced policy, including the five target tables, and requires both `organization_entitlement_allows_access` and `auth_user_role_in_org` in the expressions. Its row checks cover leads across active, pilot, suspended, pending, expired, missing, soft-deleted, and invalid-source organizations, plus one owner channel-account insert and one agent channel-account insert denial.

Before this section, that file did not insert or select follow-ups, appointments, sales profiles, or member rows, and it did not update or delete channel accounts.

### 13.3 Extension and operations

`remaining-resources.sql` adds two authenticated organizations:

- Organization A, active `manual_grant`, with an owner, an admin, and an agent.
- Organization B, active `pilot_free`, with an owner and an agent.

It also uses the fixture's non-member, suspended owner, and soft-deleted owner. Each statement runs as `authenticated` with that user's id in `request.jwt.claims`. After `RESET ROLE`, the table owner reads the stored rows and checks that rejected writes did not change them.

| Table | Allowed for the owning organization | Rejected |
| --- | --- | --- |
| `lead_follow_ups` | Owner and agent select and update their row. Owner inserts a row in the same organization. | Other organization select, update, insert, and organization move. Non-member select and insert. Suspended select and update. Soft-deleted select. Delete affects 0 rows because no delete policy exists. |
| `appointments` | Owner selects, updates, and inserts. Other organization selects its own row. | Cross-tenant select, update, and organization move. Suspended select and insert. Delete affects 0 rows. |
| `organization_sales_profiles` | Member select. Owner and admin update. Trial owner inserts the missing trial profile. Organization B owner updates its profile. | Agent update. Cross-tenant select, update, insert, and organization move. Suspended select. Delete affects 0 rows. |
| `channel_accounts` | Member select. Owner and admin update. Both owners insert into their own organization. | Agent insert and update. Cross-tenant select, update, insert, and organization move. Suspended select. Delete affects 0 rows. |
| `organization_members` | Member select of the same organization. Owner inserts and then deletes a new member in that organization. | Agent insert, update, and delete. Cross-tenant select, update, insert, delete, and organization move. Non-member, suspended, and soft-deleted select. |

The entitlement helper returned true for each active owner and false for the other organization, the suspended organization, and the soft-deleted organization. A suspended or soft-deleted member therefore cannot see protected rows even though a membership row exists. Pending, expired, missing, and invalid-source denials were exercised on `leads` by `assertions.sql` in the same run. Those cases call the same helper. They were not repeated as separate rows on all five tables.

`service_role` can read follow-ups from both organizations, including suspended and soft-deleted rows. That matches `BYPASSRLS` on `service_role`. RLS is not the worker backstop.

### 13.4 Result

`supabase/tests/organization_entitlement_rls/run.sh` completed with `PostgreSQL organization entitlement RLS integration passed`. Both the original assertion block and `remaining-resources.sql` passed. No exception was raised.

The disposable database was dropped. `zeus_member_count_test` was left as it was found.

### 13.5 What this does not prove

- The fixture is not the production schema. Foreign keys, triggers, defaults, and extra columns on these tables were not present. The policy predicates that were executed are the migration's predicates.
- `auth.uid()` is the fixture function, not Supabase Auth or PostgREST.
- `channel_account_secrets` has RLS enabled and no authenticated policy. The original assertions check that no secret policy was added. This run did not insert a secret row.
- Tables outside this extension keep the coverage already in `assertions.sql`. This run did not add new row operations for every AI or channel-substrate table.
- No Production company, including ZEUS TEST COMPANY A or B, was read or written.

### 13.6 Finding

No confirmed RLS bypass for these five tables. No application or migration change is required. The informational notes in section 12.4 are unchanged: follow-ups, appointments, channel accounts, and sales profiles have no delete policy, and a delete by an entitled owner affects zero rows.
