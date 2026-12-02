/**
 * PostgreSQL integration coverage for signup resend rate-limit RPCs.
 *
 * This environment does not provide a local Supabase/Postgres instance
 * (no `supabase`, `psql`, or Docker Postgres runtime). These tests are
 * intentionally skipped here and must be run against a migrated database
 * before claiming concurrency/RLS proof.
 *
 * Manual SQL suite: supabase/tests/signup_resend_rate_limits.sql
 */
import { describe, expect, it } from "vitest";

const hasDatabaseUrl = Boolean(
  process.env.SIGNUP_RESEND_PG_URL || process.env.DATABASE_URL
);

describe.skipIf(!hasDatabaseUrl)(
  "signup resend rate-limit Postgres integration",
  () => {
    it("requires an external migrated database URL to execute", () => {
      // Placeholder: wire a real pg client here when SIGNUP_RESEND_PG_URL is set.
      // Until then, use supabase/tests/signup_resend_rate_limits.sql.
      expect(hasDatabaseUrl).toBe(true);
    });
  }
);

describe("signup resend rate-limit integration availability", () => {
  it("documents that this Cloud Agent environment has no local Postgres", () => {
    // Explicit signal for reviewers: unit/contract tests do not prove DB concurrency.
    expect(hasDatabaseUrl).toBe(false);
  });
});
