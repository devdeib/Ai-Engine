import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const migrationPath = resolve(
  process.cwd(),
  "supabase/migrations/20261202134220_organization_entitlements.sql"
);
const migration = readFileSync(migrationPath, "utf8");
const sqlSuite = readFileSync(
  resolve(process.cwd(), "supabase/tests/organization_entitlements.sql"),
  "utf8"
);

function functionBody(name: string): string {
  const start = migration.indexOf(`CREATE OR REPLACE FUNCTION public.${name}`);
  expect(start).toBeGreaterThanOrEqual(0);
  const next = migration.indexOf("CREATE OR REPLACE FUNCTION public.", start + 1);
  const endMarker = migration.indexOf(
    "\n-- ---------------------------------------------------------------------------",
    start + 1
  );
  const end = Math.min(
    next === -1 ? migration.length : next,
    endMarker === -1 ? migration.length : endMarker
  );
  return migration.slice(start, end);
}

describe("organization entitlements migration contract (PR1)", () => {
  it("creates the five entitlement/admin tables with required constraints", () => {
    expect(migration).toContain("CREATE TABLE public.organization_entitlements");
    expect(migration).toContain(
      "CREATE TABLE public.organization_entitlement_pilot_quota"
    );
    expect(migration).toContain(
      "CREATE TABLE public.organization_entitlement_events"
    );
    expect(migration).toContain("CREATE TABLE public.platform_admins");
    expect(migration).toContain("CREATE TABLE public.platform_admin_events");

    expect(migration).toContain("REFERENCES public.organizations (id)");
    expect(migration).toContain("ON DELETE RESTRICT");
    expect(migration).toContain(
      "CHECK (admitted_count >= 0 AND admitted_count <= 2)"
    );
    expect(migration).toContain("CHECK (id = 1)");
  });

  it("keeps entitlement events durable without an organizations foreign key", () => {
    const eventsBlock = migration.slice(
      migration.indexOf("CREATE TABLE public.organization_entitlement_events"),
      migration.indexOf("CREATE TABLE public.platform_admins")
    );

    expect(eventsBlock).toContain("organization_id  UUID        NOT NULL");
    expect(eventsBlock).not.toMatch(
      /organization_id\s+UUID\s+NOT NULL\s+REFERENCES/
    );
    expect(eventsBlock).not.toContain("REFERENCES public.organizations");
  });

  it("does not introduce the forbidden single-pilot UNIQUE ((true)) index", () => {
    const ddlOnly = migration
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("--"))
      .join("\n");
    expect(ddlOnly).not.toMatch(/UNIQUE\s*\(\s*\(\s*true\s*\)\s*\)/i);
    expect(migration).toContain("WHERE access_source = 'pilot_free'");
    expect(migration).toContain("organization_entitlements_pilot_free_idx");
  });

  it("enables RLS and revokes direct anon/authenticated table access", () => {
    for (const table of [
      "organization_entitlements",
      "organization_entitlement_pilot_quota",
      "organization_entitlement_events",
      "platform_admins",
      "platform_admin_events",
    ]) {
      expect(migration).toContain(
        `ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY`
      );
      expect(migration).toContain(
        `REVOKE ALL ON TABLE public.${table} FROM anon`
      );
      expect(migration).toContain(
        `REVOKE ALL ON TABLE public.${table} FROM authenticated`
      );
    }

    expect(migration).toContain(
      "GRANT SELECT, INSERT ON TABLE public.organization_entitlement_events TO service_role"
    );
    expect(migration).toContain(
      "GRANT SELECT, INSERT ON TABLE public.platform_admin_events TO service_role"
    );
    expect(migration).not.toContain(
      "GRANT UPDATE ON TABLE public.organization_entitlement_events"
    );
    expect(migration).not.toContain(
      "GRANT DELETE ON TABLE public.organization_entitlement_events"
    );
  });

  it("installs append-only triggers on audit event tables", () => {
    expect(migration).toContain("deny_append_only_mutation");
    expect(migration).toContain(
      "BEFORE UPDATE OR DELETE ON public.organization_entitlement_events"
    );
    expect(migration).toContain(
      "BEFORE UPDATE OR DELETE ON public.platform_admin_events"
    );
  });

  it("defines SECURITY DEFINER RPCs with restricted search_path and service_role execute", () => {
    for (const fn of [
      "mutate_organization_entitlement",
      "try_admit_pilot_organization",
      "set_public_signup_enabled",
      "finalize_signup_quota_loser",
      "provision_organization_as_admin",
    ]) {
      expect(migration).toContain(`CREATE OR REPLACE FUNCTION public.${fn}`);
      expect(migration).toContain(`GRANT EXECUTE ON FUNCTION public.${fn}`);
    }

    expect(migration).toContain("SECURITY DEFINER");
    expect(migration).toContain("SET search_path = public");

    expect(migration).toContain(
      "REVOKE ALL ON FUNCTION public.mutate_organization_entitlement(UUID, TEXT, TEXT, UUID, TEXT, TIMESTAMPTZ, BOOLEAN, TEXT, JSONB) FROM anon"
    );
    expect(migration).toContain(
      "GRANT EXECUTE ON FUNCTION public.mutate_organization_entitlement(UUID, TEXT, TEXT, UUID, TEXT, TIMESTAMPTZ, BOOLEAN, TEXT, JSONB) TO service_role"
    );
    expect(migration).toContain(
      "GRANT EXECUTE ON FUNCTION public.try_admit_pilot_organization(UUID, TEXT, UUID, JSONB) TO service_role"
    );
  });

  it("keeps internal helpers unexecutable by service_role/anon/authenticated", () => {
    expect(migration).toContain(
      "REVOKE ALL ON FUNCTION public._lock_pilot_quota() FROM service_role"
    );
    expect(migration).toContain(
      "REVOKE ALL ON FUNCTION public._reconcile_pilot_quota() FROM service_role"
    );
    expect(migration).toContain(
      "REVOKE ALL ON FUNCTION public._insert_entitlement_event(UUID, TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT, JSONB) FROM service_role"
    );
  });

  it("marks the expiry helper STABLE because it uses NOW()", () => {
    const body = functionBody("_entitlement_access_still_denied");
    expect(body).toMatch(/LANGUAGE sql\s+STABLE/);
    expect(body).not.toMatch(/LANGUAGE sql\s+IMMUTABLE/);
    expect(body).toContain("NOW()");
    // Pure error helper may remain IMMUTABLE (no clock dependency).
    expect(functionBody("_entitlement_error")).toMatch(/LANGUAGE sql\s+IMMUTABLE/);
    // Success payload depends on the STABLE expiry helper.
    expect(functionBody("_entitlement_success")).toMatch(/LANGUAGE sql\s+STABLE/);
  });

  it("enforces public_signup_enabled under the quota lock for new admits", () => {
    const tryAdmit = functionBody("try_admit_pilot_organization");
    expect(tryAdmit).toContain("_lock_pilot_quota");
    expect(tryAdmit).toContain("PUBLIC_SIGNUP_DISABLED");
    expect(tryAdmit).toContain("IF NOT v_quota.public_signup_enabled THEN");
    expect(tryAdmit).toContain("access_source = 'pilot_free'");
    expect(tryAdmit).toContain(
      "Idempotent re-admit remains safe even when public signup is disabled"
    );

    const mutate = functionBody("mutate_organization_entitlement");
    expect(mutate).toContain("PUBLIC_SIGNUP_DISABLED");
    expect(mutate).toContain("p_actor_type = 'signup'");
    expect(mutate).toContain("NOT v_quota.public_signup_enabled");
    expect(mutate).toContain("Administrative actors");
  });

  it("validates ownership before any quota-loser cleanup mutation", () => {
    const body = functionBody("finalize_signup_quota_loser");
    expect(body).toContain("Lock + validation phase (no mutations yet)");
    expect(body).toContain("USER_NOT_FOUND");
    expect(body).toContain("OWNERSHIP_MISMATCH");
    expect(body).toContain("role = 'owner'");
    expect(body).toContain("Mutation phase (same transaction)");
    // Org soft-delete must appear after the ownership check.
    expect(body.indexOf("OWNERSHIP_MISMATCH")).toBeLessThan(
      body.indexOf("SET deleted_at = NOW()")
    );
    expect(body.indexOf("USER_NOT_FOUND")).toBeLessThan(
      body.indexOf("SET deleted_at = NOW()")
    );
    expect(body).toContain("cannot finalize quota loser for an admitted pilot");
  });

  it("uses quota → org FOR UPDATE → entitlement lock order on quota-affecting paths", () => {
    const tryAdmit = functionBody("try_admit_pilot_organization");
    const finalize = functionBody("finalize_signup_quota_loser");
    const mutate = functionBody("mutate_organization_entitlement");

    for (const body of [tryAdmit, finalize]) {
      const quotaPos = body.indexOf("v_quota := public._lock_pilot_quota()");
      const orgForUpdatePos = body.search(
        /FROM public\.organizations[\s\S]*?FOR UPDATE/
      );
      const entForUpdatePos = body.search(
        /FROM public\.organization_entitlements[\s\S]*?FOR UPDATE/
      );
      expect(quotaPos).toBeGreaterThanOrEqual(0);
      expect(orgForUpdatePos).toBeGreaterThan(quotaPos);
      expect(entForUpdatePos).toBeGreaterThan(orgForUpdatePos);
    }

    // Direct mutate(... pilot_admit ...) must lock quota BEFORE reading org
    // deleted_at under FOR UPDATE (regression for stale deleted_at race).
    const pilotOpsPos = mutate.indexOf("v_pilot_ops :=");
    const quotaBranch = mutate.slice(pilotOpsPos);
    const ifPilotPos = quotaBranch.indexOf("IF v_pilot_ops THEN");
    const elsePos = quotaBranch.indexOf("ELSE", ifPilotPos);
    const pilotBranch = quotaBranch.slice(ifPilotPos, elsePos);

    const mutateQuotaPos = pilotBranch.indexOf(
      "v_quota := public._lock_pilot_quota()"
    );
    const mutateOrgForUpdatePos = pilotBranch.search(
      /FROM public\.organizations[\s\S]*?FOR UPDATE/
    );
    const mutateOrgDeletedCheckPos = pilotBranch.indexOf(
      "p_action = 'pilot_admit' AND v_org_deleted_at IS NOT NULL"
    );
    expect(mutateQuotaPos).toBeGreaterThanOrEqual(0);
    expect(mutateOrgForUpdatePos).toBeGreaterThan(mutateQuotaPos);
    expect(mutateOrgDeletedCheckPos).toBeGreaterThan(mutateOrgForUpdatePos);
    expect(pilotBranch).toContain("ORG_DELETED");

    // Entitlement lock follows the pilot-ops org lock in the full function body.
    const mutateEntPos = mutate.search(
      /FROM public\.organization_entitlements[\s\S]*?FOR UPDATE/
    );
    const mutateQuotaAbs = mutate.indexOf(
      "v_quota := public._lock_pilot_quota()"
    );
    expect(mutateEntPos).toBeGreaterThan(mutateQuotaAbs);
  });

  it("rejects pilot_admit for soft-deleted organizations", () => {
    const mutate = functionBody("mutate_organization_entitlement");
    expect(mutate).toContain("ORG_DELETED");
    expect(mutate).toContain("p_action = 'pilot_admit'");
    expect(mutate).toContain("v_org_deleted_at IS NOT NULL");
    expect(mutate).toContain(
      "pilot_admit rejected because the organization is soft-deleted"
    );

    const tryAdmit = functionBody("try_admit_pilot_organization");
    expect(tryAdmit).toContain("ORG_DELETED");
    expect(tryAdmit).toContain("v_org_deleted_at IS NOT NULL");
  });

  it("serializes pilot mutations with FOR UPDATE and recounts admitted_count", () => {
    expect(migration).toContain("FOR UPDATE");
    expect(migration).toContain("_lock_pilot_quota");
    expect(migration).toContain("_reconcile_pilot_quota");
    expect(migration).toContain("WHERE access_source = 'pilot_free'");
    expect(migration).toContain("admitted_count = v_count");
    expect(migration).toContain("PILOT_QUOTA_EXHAUSTED");
  });

  it("preserves suspension across source changes and only clears it on reactivate", () => {
    expect(migration).toContain(
      "v_new_status := v_row.status; -- suspended/active/expired preserved"
    );
    expect(migration).toContain("WHEN 'reactivate' THEN");
    expect(migration).toContain("v_row.suspended_at := NULL");
    expect(migration).toContain("v_row.suspended_reason := NULL");
    expect(migration).toContain(
      "reactivate rejected because access_source is none"
    );
    expect(migration).toContain(
      "set_expiry rejected because there is no valid access source"
    );
  });

  it("backfills existing organizations to active + manual_grant with audit events", () => {
    expect(migration).toContain("'manual_grant'");
    expect(migration).toContain("'backfill_active'");
    expect(migration).toContain(
      "backfill_active from existing organization"
    );
    expect(migration).toContain("actor_type");
    expect(migration).toContain("'system'");
  });

  it("does not wire enforcement or signup behavior changes", () => {
    expect(migration).not.toContain("handle_new_user");
    expect(migration).not.toContain("getOrgContext");
    expect(migration).not.toContain("assertOrganizationAccess");
    expect(migration).not.toContain("ingestChannelWebhook");
    expect(migration).not.toContain("executeClaimedJob");
    expect(migration).not.toContain("CREATE POLICY");
  });

  it("documents Postgres coverage for switch, expiry helper, and cleanup validation", () => {
    expect(sqlSuite).toContain("_entitlement_access_still_denied");
    expect(sqlSuite).toContain("PUBLIC_SIGNUP_DISABLED");
    expect(sqlSuite).toContain("public_signup_enabled");
    expect(sqlSuite).toContain("OWNERSHIP_MISMATCH");
    expect(sqlSuite).toContain("USER_NOT_FOUND");
    expect(sqlSuite).toContain("finalize_signup_quota_loser");
    expect(sqlSuite).toContain("signup_race_loser_cleanup");
    expect(sqlSuite).toContain("ROLLBACK TO SAVEPOINT cleanup_rpc_tx");
    expect(sqlSuite).toContain("ORG_DELETED");
    expect(sqlSuite).toContain("soft_deleted_mutate_pilot");
    expect(sqlSuite).toContain("pilot_cleanup_rejected");
    expect(sqlSuite).toContain("stale deleted_at race");
    expect(sqlSuite).toContain(
      "does NOT run true multi-session concurrency tests"
    );
  });

  it("hardens the SQL suite for shared-production execution safety", () => {
    expect(sqlSuite).toContain("BEGIN;");
    expect(sqlSuite).toContain("ROLLBACK;");
    expect(sqlSuite).toContain("SET LOCAL lock_timeout");
    expect(sqlSuite).toContain("_ent_run");
    expect(sqlSuite).toContain("@example.invalid");
    expect(sqlSuite).toContain("existing pilot_free entitlement");
    expect(sqlSuite).toContain("Trigger stays ENABLED");
    expect(sqlSuite).not.toContain("DISABLE TRIGGER");
    expect(sqlSuite).not.toContain("ENABLE TRIGGER");
    expect(sqlSuite).toContain("_ent_quota_snapshot");
    expect(sqlSuite).toContain("Do NOT execute statement-by-statement");
  });
});
