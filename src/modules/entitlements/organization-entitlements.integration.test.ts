/**
 * PostgreSQL integration coverage for organization entitlement RPCs.
 *
 * This Cloud Agent environment does not provide a local Supabase/Postgres
 * instance (no `supabase`, `psql`, or Docker Postgres runtime). These tests
 * are intentionally skipped here and must be run against a migrated database
 * before claiming concurrency/RLS proof.
 *
 * Manual SQL suite: supabase/tests/organization_entitlements.sql
 */
import { describe, expect, it } from "vitest";

const hasDatabaseUrl = Boolean(
  process.env.ENTITLEMENTS_PG_URL || process.env.DATABASE_URL
);

describe.skipIf(!hasDatabaseUrl)(
  "organization entitlements Postgres integration",
  () => {
    it("requires an external migrated database URL to execute", () => {
      // Placeholder: wire a real pg client when ENTITLEMENTS_PG_URL is set.
      // Until then, use supabase/tests/organization_entitlements.sql.
      expect(hasDatabaseUrl).toBe(true);
    });
  }
);

describe("organization entitlements integration availability", () => {
  it("documents that this Cloud Agent environment has no local Postgres", () => {
    expect(hasDatabaseUrl).toBe(false);
  });
});
