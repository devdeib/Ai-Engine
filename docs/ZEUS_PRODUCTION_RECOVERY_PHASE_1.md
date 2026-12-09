# ZEUS production recovery — Phase 1

Date: 28 November 2026 (Asia/Riyadh)

Repository: `devdeib/Ai-Engine`  
Source branch inspected: `main` (`e1a282ba1b3d48dab027da74002f975df243eb33`)  
Supabase CLI used: `npx supabase` 3.4.0

Phase 1 stopped before any Supabase project was created. Two stop conditions were met. No application code was changed. No Vercel variable was changed. No production deployment was started. No existing Supabase project was deleted or overwritten. No administrator was created. Public signup was not enabled. Channel providers were not configured.

---

## Result

| Item | Result |
| --- | --- |
| New project reference ID | Not created |
| Selected region | Not selected. UAE is not available. |
| Migrations applied | 0 |
| Schema verification | Not run. There is no new database. |
| `on_auth_user_created` / `handle_new_user` | Present in `supabase/migrations/20260819000001_foundation.sql`. Not installed on a hosted database. |
| Account verified as the main account | No. The CLI has no access token, so no account is selected. |

---

## What was completed

### CLI and repository configuration

- `supabase` is not installed globally. `npx supabase` resolves to version 3.4.0.
- `~/.supabase` contains telemetry only. There is no stored login profile.
- `supabase orgs list` and `supabase projects list` both return `AccessTokenRequiredError`. No `SUPABASE_ACCESS_TOKEN` is set in this environment.
- `supabase/config.toml` is the local development file. It sets Postgres major version 15 and has no `project_id`. It was not modified.
- The repository is not linked to a hosted project. `supabase/.temp/` is gitignored and was not created.

Because no account is selected, the main account could not be verified. Project creation was not attempted.

### Migrations present and ordered

All 25 files are in `supabase/migrations/`. Filename order is the apply order. Each file's stated dependency matches the previous file. None of these files was edited.

| # | File |
| --- | --- |
| 1 | `20260819000001_foundation.sql` |
| 2 | `20260819000002_fix_organization_members_rls.sql` |
| 3 | `20260819000003_leads.sql` |
| 4 | `20260820000001_lead_activities.sql` |
| 5 | `20260820000002_conversations.sql` |
| 6 | `20260820000003_lead_follow_ups.sql` |
| 7 | `20260820000004_appointments.sql` |
| 8 | `20260820000005_lead_activity_types.sql` |
| 9 | `20260820000006_ai_message_authorship.sql` |
| 10 | `20260822000001_ai_execution_jobs.sql` |
| 11 | `20260822000002_ai_tool_actions.sql` |
| 12 | `20260822000003_ai_sales_analyses.sql` |
| 13 | `20260822000004_ai_sales_recommendations.sql` |
| 14 | `20260827000001_channel_enums.sql` |
| 15 | `20260827000002_channel_substrate.sql` |
| 16 | `20260827000003_channel_reliability.sql` |
| 17 | `20260827000004_external_channel_generalization.sql` |
| 18 | `20260827000005_whatsapp_channel.sql` |
| 19 | `20260827000006_email_channel.sql` |
| 20 | `20260828000001_sms_channel.sql` |
| 21 | `20260830000001_channel_account_lifecycle_rls.sql` |
| 22 | `20260830000002_channel_identity_attach.sql` |
| 23 | `20260831000001_organization_sales_profiles.sql` |
| 24 | `20260909000001_telegram_channel.sql` |
| 25 | `20260912000001_lead_qualification_facts.sql` |

`handle_new_user` and the trigger `on_auth_user_created` are defined in file 1. They are not installed anywhere until these files are applied to a Supabase project.

---

## Stop condition: UAE is not an available region

`supabase projects create --region` in CLI 3.4.0 accepts only:

`ap-east-1`, `ap-northeast-1`, `ap-northeast-2`, `ap-south-1`, `ap-southeast-1`, `ap-southeast-2`, `ca-central-1`, `eu-central-1`, `eu-central-2`, `eu-north-1`, `eu-west-1`, `eu-west-2`, `eu-west-3`, `sa-east-1`, `us-east-1`, `us-east-2`, `us-west-1`, `us-west-2`

There is no `me-central-1` and no UAE code.

The Supabase region guide (https://supabase.com/docs/guides/platform/regions) names these specific regions:

| Code | Name in the guide |
| --- | --- |
| `us-west-1` | West US (North California) |
| `us-west-2` | West US (Oregon) |
| `us-east-1` | East US (North Virginia) |
| `us-east-2` | East US (Ohio) |
| `ca-central-1` | Canada (Central) |
| `eu-west-1` | West EU (Ireland) |
| `eu-west-2` | West Europe (London) |
| `eu-west-3` | West EU (Paris) |
| `eu-central-1` | Central EU (Frankfurt) |
| `eu-central-2` | Central Europe (Zurich) |
| `eu-north-1` | North EU (Stockholm) |
| `ap-south-1` | South Asia (Mumbai) |
| `ap-southeast-1` | Southeast Asia (Singapore) |
| `ap-northeast-1` | Northeast Asia (Tokyo) |
| `ap-northeast-2` | Northeast Asia (Seoul) |
| `ap-southeast-2` | Oceania (Sydney) |
| `sa-east-1` | South America (São Paulo) |

The CLI also lists `ap-east-1`. The public region guide does not name that code. It is not a UAE region.

The guide's general groupings (Americas, Europe, APAC) are capacity placements, not a UAE location. They were not used.

No other region was selected.

The live per-organization region list (`GET /v1/projects/available-regions`) was not called, because that call requires the account token that is missing. The CLI flag list and the public guide agree that UAE is absent.

---

## Stop condition: main account is not selected

Phase 1 requires the signed-in Supabase account to be confirmed as the main account before a project is created.

This environment is not logged in. `supabase orgs list` cannot show the account email, organization id, or existing projects. Creating a project from here could land in the wrong account, so it was not attempted.

No access token was requested in chat, printed, or written into the repository.

---

## What was not done

- No Supabase project was created.
- No project was linked.
- No migration was applied.
- No schema, function, trigger, or RLS check was run against a hosted database.
- No administrator user was created.
- `ALLOW_PUBLIC_SIGNUP` was not set.
- Channel providers were not configured.
- Vercel project `ai-engine` was not changed.
- Production URL `https://ai-engine-ecru.vercel.app` was not redeployed.
- Application source was not modified. This file is the only addition.

---

## Migration and schema results

| Check | Result |
| --- | --- |
| Successfully applied migrations | 0 |
| Tables | Not created |
| Functions | Not created |
| Triggers | Not created |
| RLS policies | Not created |

The expected hosted result, once a project exists and `supabase db push` succeeds, remains the set already inventoried in the recovery audit: 25 migration versions, 19 application tables, `handle_new_user`, and trigger `on_auth_user_created` on `auth.users`. That inventory was not re-executed here.

---

## Warnings

- The old project `xksqqpjrwadgkekfyusn` was not touched. There is still no backup.
- A new project in any non-UAE region will store the database outside the UAE. That has to be an explicit decision.
- `npx supabase` 3.4.0 was used. It was not added as a project dependency.

---

## Next steps, after approval

Phase 2 is still administrator creation and application connection. It cannot start until Phase 1 actually creates the project.

1. Choose one specific region code from the table above. Phase 1 will not pick one.
2. Make the main Supabase account available to this environment as a user-scoped access token (`SUPABASE_ACCESS_TOKEN` or `supabase login`). Do not paste the token into chat or commit it. A project-scoped token cannot list organizations.
3. After login, list organizations and confirm the selected organization is the main account before `projects create`.
4. Create a new empty project in that confirmed organization and the chosen region. Do not delete or change `prime`, `la-dolce-casa`, `tiqit`, or any other existing project.
5. Link this repository and run `supabase db push` so the 25 files apply in order.
6. Confirm `supabase_migrations.schema_migrations` has 25 versions and that `on_auth_user_created` exists.
7. Stop again before creating the administrator and before changing Vercel.

Suggested project label when creation is approved: `zeus-production`. The app will use the generated project ref, not the label.
