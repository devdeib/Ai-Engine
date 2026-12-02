import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const migrationPath = resolve(
  process.cwd(),
  "supabase/migrations/20261203000001_organization_entitlements.sql"
);
const migration = readFileSync(migrationPath, "utf8");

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
    // Ignore explanatory comments; only reject actual index/constraint DDL.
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
      expect(migration).toContain(
        `GRANT EXECUTE ON FUNCTION public.${fn}`
      );
    }

    expect(migration).toContain("SECURITY DEFINER");
    expect(migration).toContain("SET search_path = public");

    expect(migration).toContain(
      "REVOKE ALL ON FUNCTION public.mutate_organization_entitlement(UUID, TEXT, TEXT, UUID, TEXT, TIMESTAMPTZ, BOOLEAN, TEXT, JSONB) FROM anon"
    );
    expect(migration).toContain(
      "REVOKE ALL ON FUNCTION public.mutate_organization_entitlement(UUID, TEXT, TEXT, UUID, TEXT, TIMESTAMPTZ, BOOLEAN, TEXT, JSONB) FROM authenticated"
    );
    expect(migration).toContain(
      "GRANT EXECUTE ON FUNCTION public.mutate_organization_entitlement(UUID, TEXT, TEXT, UUID, TEXT, TIMESTAMPTZ, BOOLEAN, TEXT, JSONB) TO service_role"
    );
    expect(migration).toContain(
      "GRANT EXECUTE ON FUNCTION public.try_admit_pilot_organization(UUID, TEXT, UUID, JSONB) TO service_role"
    );
    expect(migration).toContain(
      "GRANT EXECUTE ON FUNCTION public.set_public_signup_enabled(BOOLEAN, UUID, TEXT, JSONB) TO service_role"
    );
    expect(migration).toContain(
      "GRANT EXECUTE ON FUNCTION public.finalize_signup_quota_loser(UUID, UUID, JSONB) TO service_role"
    );
    expect(migration).toContain(
      "GRANT EXECUTE ON FUNCTION public.provision_organization_as_admin(TEXT, TEXT, UUID, UUID, TEXT, TIMESTAMPTZ, JSONB) TO service_role"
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

  it("serializes pilot mutations with FOR UPDATE and recounts admitted_count", () => {
    expect(migration).toContain("FOR UPDATE");
    expect(migration).toContain("_lock_pilot_quota");
    expect(migration).toContain("_reconcile_pilot_quota");
    expect(migration).toContain(
      "WHERE access_source = 'pilot_free'"
    );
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
});
