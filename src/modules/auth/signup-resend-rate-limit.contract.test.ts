import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const migration = readFileSync(
  resolve(
    process.cwd(),
    "supabase/migrations/20261202000001_signup_resend_rate_limits.sql"
  ),
  "utf8"
);

describe("signup resend rate-limit migration contract", () => {
  it("stores hashed identifiers only and denies direct table access", () => {
    expect(migration).toContain("auth_signup_resend_rate_limits");
    expect(migration).toContain("email_hash");
    expect(migration).toContain("ENABLE ROW LEVEL SECURITY");
    expect(migration).toContain(
      "REVOKE ALL ON TABLE public.auth_signup_resend_rate_limits FROM anon"
    );
    expect(migration).toContain(
      "REVOKE ALL ON TABLE public.auth_signup_resend_rate_limits FROM authenticated"
    );
  });

  it("claims attempts atomically with an advisory lock and window limits", () => {
    expect(migration).toContain("claim_signup_resend_attempt");
    expect(migration).toContain("SECURITY DEFINER");
    expect(migration).toContain("pg_advisory_xact_lock");
    expect(migration).toContain("FOR UPDATE");
    expect(migration).toContain("INTERVAL '60 seconds'");
    expect(migration).toContain("INTERVAL '15 minutes'");
    expect(migration).toContain("INTERVAL '60 minutes'");
    expect(migration).toContain("v_count_15 >= 3");
    expect(migration).toContain("v_count_60 >= 5");
  });
});
