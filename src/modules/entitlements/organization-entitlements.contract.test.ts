import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const pr1Migration = readFileSync(
  resolve(
    process.cwd(),
    "supabase/migrations/20261202134220_organization_entitlements.sql"
  ),
  "utf8"
);
const freeAccessMigration = readFileSync(
  resolve(
    process.cwd(),
    "supabase/migrations/20261202144205_free_access_no_organization_cap.sql"
  ),
  "utf8"
);
const sqlSuite = readFileSync(
  resolve(process.cwd(), "supabase/tests/organization_entitlements.sql"),
  "utf8"
);
const rejectDeletedMigration = readFileSync(
  resolve(
    process.cwd(),
    "supabase/migrations/20261204141118_reject_reactivate_soft_deleted_organization.sql"
  ),
  "utf8"
);

function functionBody(migration: string, name: string): string {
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

describe("organization entitlements PR1 schema (applied baseline)", () => {
  it("created entitlement tables without the forbidden single-pilot unique index", () => {
    expect(pr1Migration).toContain("CREATE TABLE public.organization_entitlements");
    expect(pr1Migration).toContain(
      "CREATE TABLE public.organization_entitlement_pilot_quota"
    );
    const ddlOnly = pr1Migration
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("--"))
      .join("\n");
    expect(ddlOnly).not.toMatch(/UNIQUE\s*\(\s*\(\s*true\s*\)\s*\)/i);
  });
});

describe("free access corrective migration (no organization cap)", () => {
  it("drops the admitted_count cap and keeps the manual registration switch", () => {
    expect(freeAccessMigration).toContain(
      "DROP COLUMN IF EXISTS admitted_count"
    );
    expect(freeAccessMigration).toContain("set_public_signup_enabled");
    expect(freeAccessMigration).not.toContain("PILOT_QUOTA_EXHAUSTED");
    expect(freeAccessMigration).not.toContain("admitted_count <= 2");
    expect(freeAccessMigration).not.toContain("v_count >= 2");
  });

  it("does not force public_signup_enabled back to TRUE", () => {
    // Preserve the owner's configured registration switch exactly.
    expect(freeAccessMigration).not.toMatch(
      /UPDATE\s+public\.organization_entitlement_pilot_quota[\s\S]*?public_signup_enabled\s*=\s*TRUE/i
    );
    expect(freeAccessMigration).toContain(
      "Intentionally do NOT update public_signup_enabled here"
    );
    // Original schema migration still owns the default-enabled seed.
    expect(pr1Migration).toMatch(
      /INSERT INTO public\.organization_entitlement_pilot_quota[\s\S]*public_signup_enabled/i
    );
  });

  it("disables automatic expiration enforcement", () => {
    const accessHelper = functionBody(
      freeAccessMigration,
      "_entitlement_access_still_denied"
    );
    expect(accessHelper).toContain("IMMUTABLE");
    expect(accessHelper).not.toContain("NOW()");
    expect(accessHelper).not.toContain("p_expires_at <=");

    const mutate = functionBody(
      freeAccessMigration,
      "mutate_organization_entitlement"
    );
    expect(mutate).toContain("EXPIRATION_DISABLED");
    expect(mutate).toContain("p_action IN ('expire', 'set_expiry')");
  });

  it("grants unlimited free access via try_admit without a quota check", () => {
    const tryAdmit = functionBody(
      freeAccessMigration,
      "try_admit_pilot_organization"
    );
    expect(tryAdmit).toContain("PUBLIC_SIGNUP_DISABLED");
    expect(tryAdmit).toContain("grant_manual");
    expect(tryAdmit).toContain("free_access");
    expect(tryAdmit).not.toContain("PILOT_QUOTA_EXHAUSTED");
    expect(tryAdmit).not.toContain("admitted_count");
  });

  it("auto-grants active free access from handle_new_user", () => {
    const handleNewUser = functionBody(freeAccessMigration, "handle_new_user");
    expect(handleNewUser).toContain("INSERT INTO public.organization_entitlements");
    expect(handleNewUser).toContain("'active'");
    expect(handleNewUser).toContain("'manual_grant'");
    expect(handleNewUser).toContain("auto free access on signup");
  });

  it("preserves manual suspend/reactivate and soft-deleted grant rejection", () => {
    const mutate = functionBody(
      freeAccessMigration,
      "mutate_organization_entitlement"
    );
    expect(mutate).toContain("WHEN 'suspend' THEN");
    expect(mutate).toContain("WHEN 'reactivate' THEN");
    expect(mutate).toContain("ORG_DELETED");
    expect(mutate).toContain("REASON_REQUIRED");
  });

  it("disables quota-loser soft-delete cleanup", () => {
    const finalize = functionBody(
      freeAccessMigration,
      "finalize_signup_quota_loser"
    );
    expect(finalize).toContain("QUOTA_DISABLED");
    expect(finalize).not.toContain("banned_until");
    expect(finalize).not.toContain("deleted_at = NOW()");
  });

  it("admin provision always grants free access without expiry", () => {
    const provision = functionBody(
      freeAccessMigration,
      "provision_organization_as_admin"
    );
    expect(provision).toContain("'manual_grant'");
    expect(provision).toContain("'expires_at', NULL");
    expect(provision).toContain("expires_at_ignored");
  });

  it("normalizes every non-deleted org to active/manual_grant unless suspended", () => {
    const normalize = functionBody(
      freeAccessMigration,
      "_apply_free_access_normalization"
    );
    expect(normalize).toContain("free-access backfill");
    expect(normalize).toContain("free_access_backfill");
    expect(normalize).toContain("free_access_normalization");
    expect(normalize).toContain("expires_at = NULL");
    expect(normalize).toContain("WHEN e.status = 'suspended' THEN 'suspended'");
    expect(normalize).toContain("ELSE 'active'");
    expect(normalize).toContain("access_source = 'manual_grant'");
    expect(normalize).toContain("e.status NOT IN ('active', 'suspended')");
    // Suspension metadata must not be cleared by normalization.
    expect(normalize).not.toContain("suspended_at = NULL");
    expect(normalize).not.toContain("suspended_reason = NULL");
  });

  it("does not wire enforcement call sites or billing", () => {
    expect(freeAccessMigration).not.toContain("getOrgContext");
    expect(freeAccessMigration).not.toContain("assertOrganizationAccess");
    expect(freeAccessMigration).not.toContain("stripe");
    expect(freeAccessMigration).not.toContain("CREATE POLICY");
  });
});

describe("soft-deleted reactivate rejection", () => {
  it("returns ORG_DELETED before any entitlement write and does not change grants", () => {
    const mutate = functionBody(
      rejectDeletedMigration,
      "mutate_organization_entitlement"
    );
    const branch = mutate.slice(mutate.indexOf("WHEN 'reactivate' THEN"));
    const deletedReturn = branch.indexOf("'ORG_DELETED'");
    const update = branch.indexOf("UPDATE public.organization_entitlements");
    const insert = branch.indexOf("_insert_entitlement_event");

    expect(mutate).toContain("SECURITY DEFINER");
    expect(mutate).toContain("SET search_path = public");
    expect(deletedReturn).toBeGreaterThan(0);
    expect(update).toBeGreaterThan(deletedReturn);
    expect(insert).toBeGreaterThan(deletedReturn);
    expect(mutate).toContain("IF v_row.status = 'suspended' THEN");
    expect(mutate).toContain("v_idempotent := TRUE");
    expect(rejectDeletedMigration).not.toMatch(/^\s*GRANT\b/im);
    expect(rejectDeletedMigration).not.toMatch(/^\s*REVOKE\b/im);
    expect(sqlSuite).toContain("expected ORG_DELETED for soft-deleted reactivate");
    expect(sqlSuite).toContain(
      "soft-deleted reactivate changed the entitlement row"
    );
    expect(sqlSuite).toContain("soft-deleted reactivate wrote an entitlement event");
  });
});

describe("organization entitlements PostgreSQL job", () => {
  const workflow = readFileSync(
    resolve(process.cwd(), ".github/workflows/platform-admin-bootstrap-pg15.yml"),
    "utf8"
  );
  const runner = readFileSync(
    resolve(process.cwd(), "supabase/tests/organization_entitlements/run.sh"),
    "utf8"
  );

  it("runs the real entitlement migrations and the SQL suite on PostgreSQL 15", () => {
    expect(workflow).toContain("organization-entitlements:");
    expect(workflow).toContain("zeus_organization_entitlements_test");
    expect(workflow).toContain("supabase/tests/organization_entitlements/run.sh");
    expect(workflow).toContain("supabase/tests/platform_admin_bootstrap/run.sh");
    expect(workflow).toContain("supabase/tests/lookup_auth_user_emails/run.sh");
    expect(workflow).toContain("supabase/tests/lookup_organization_member_counts/run.sh");
    expect(workflow).toContain("supabase/tests/organization_entitlement_rls/run.sh");
    expect(runner).toContain("ON_ERROR_STOP=1");
    expect(runner).toContain("supabase/tests/organization_entitlements.sql");
    expect(runner.indexOf("20261202134220_organization_entitlements.sql")).toBeLessThan(
      runner.indexOf("20261202144205_free_access_no_organization_cap.sql")
    );
    expect(runner.indexOf("20261202144205_free_access_no_organization_cap.sql")).toBeLessThan(
      runner.indexOf("20261204141118_reject_reactivate_soft_deleted_organization.sql")
    );
    expect(runner.indexOf("20261204141118_reject_reactivate_soft_deleted_organization.sql")).toBeLessThan(
      runner.indexOf("supabase/tests/organization_entitlements.sql")
    );
    expect(runner.indexOf("Applying tenant access prerequisite")).toBeGreaterThan(
      runner.indexOf("20261204141118_reject_reactivate_soft_deleted_organization.sql")
    );
    expect(runner.indexOf("Applying organization entitlement RLS policies")).toBeGreaterThan(
      runner.indexOf("Applying tenant access prerequisite")
    );
    expect(runner.indexOf("Running organization entitlements SQL suite")).toBeGreaterThan(
      runner.indexOf("Applying organization entitlement RLS policies")
    );
    expect(runner.indexOf("Running organization entitlement lifecycle")).toBeGreaterThan(
      runner.indexOf("Running organization entitlements SQL suite")
    );
    expect(runner).toContain("tenant-access-prerequisite.sql");
    expect(runner).toContain("20261203131726_organization_entitlement_rls.sql");
    expect(runner).toContain("lifecycle.sql");
  });
});

describe("free access SQL suite documentation", () => {
  it("covers registration switch, unlimited admits, and suspend without quota", () => {
    expect(sqlSuite).toContain("20261202144205_free_access_no_organization_cap");
    expect(sqlSuite).toContain("PUBLIC_SIGNUP_DISABLED");
    expect(sqlSuite).toContain("Unlimited free admits (no organization-count cap)");
    expect(sqlSuite).toContain("EXPIRATION_DISABLED");
    expect(sqlSuite).toContain("QUOTA_DISABLED");
    expect(sqlSuite).not.toContain("PILOT_QUOTA_EXHAUSTED");
    expect(sqlSuite).toContain("ROLLBACK;");
  });

  it("fails the suite with RAISE EXCEPTION on incorrect outcomes", () => {
    expect(sqlSuite).toContain("RAISE EXCEPTION");
    expect(sqlSuite).toContain("expected 3 active free orgs without expiry");
    expect(sqlSuite).toContain("expected PUBLIC_SIGNUP_DISABLED");
    expect(sqlSuite).toContain("expected QUOTA_DISABLED from finalize");
    expect(sqlSuite).toContain("expired/none normalize failed");
    expect(sqlSuite).toContain("suspended normalize failed");
    expect(sqlSuite).toContain("pending/none normalize failed");
    expect(sqlSuite).toContain(
      "finalize_signup_quota_loser must not soft-delete organizations"
    );
  });

  it("uses a valid data-modifying CTE for the Free D fixture", () => {
    expect(sqlSuite).toContain("WITH inserted AS (");
    expect(sqlSuite).toContain("SELECT 'd', id FROM inserted");
    expect(sqlSuite).not.toMatch(
      /FROM\s*\(\s*INSERT\s+INTO\s+public\.organizations/i
    );
  });
});
