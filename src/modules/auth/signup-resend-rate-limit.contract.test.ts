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
    expect(migration).toContain("auth_signup_resend_global_guard");
    expect(migration).toContain("email_hash");
    expect(migration).toContain("attempts");
    expect(migration).toContain("ENABLE ROW LEVEL SECURITY");
    expect(migration).toContain(
      "REVOKE ALL ON TABLE public.auth_signup_resend_rate_limits FROM anon"
    );
    expect(migration).toContain(
      "REVOKE ALL ON TABLE public.auth_signup_resend_rate_limits FROM authenticated"
    );
  });

  it("restricts claim/release RPCs to service_role and sets a safe search_path", () => {
    expect(migration).toContain("claim_signup_resend_attempt");
    expect(migration).toContain("release_signup_resend_attempt");
    expect(migration).toContain("SECURITY DEFINER");
    expect(migration).toContain("SET search_path = public");
    expect(migration).toContain(
      "REVOKE ALL ON FUNCTION public.claim_signup_resend_attempt(TEXT) FROM anon"
    );
    expect(migration).toContain(
      "REVOKE ALL ON FUNCTION public.claim_signup_resend_attempt(TEXT) FROM authenticated"
    );
    expect(migration).toContain(
      "GRANT EXECUTE ON FUNCTION public.claim_signup_resend_attempt(TEXT) TO service_role"
    );
    expect(migration).toContain(
      "GRANT EXECUTE ON FUNCTION public.release_signup_resend_attempt(TEXT, UUID) TO service_role"
    );
    expect(migration).not.toMatch(
      /GRANT EXECUTE ON FUNCTION public\.claim_signup_resend_attempt\(TEXT\) TO anon/
    );
  });

  it("claims attempts atomically with advisory locks, windows, retention, and global guard", () => {
    expect(migration).toContain("pg_advisory_xact_lock");
    expect(migration).toContain("FOR UPDATE");
    expect(migration).toContain("INTERVAL '60 seconds'");
    expect(migration).toContain("INTERVAL '15 minutes'");
    expect(migration).toContain("INTERVAL '60 minutes'");
    expect(migration).toContain("v_count_15 >= 3");
    expect(migration).toContain("v_count_60 >= 5");
    expect(migration).toContain("INTERVAL '2 days'");
    expect(migration).toContain("v_new_hash_cap");
    expect(migration).toContain("global_limit");
    expect(migration).toContain("^[a-f0-9]{64}$");
    expect(migration).toContain("gen_random_uuid()");
    expect(migration).toContain("attempt_id");
    expect(migration).toContain("p_attempt_id");
    expect(migration).toContain(
      "WHERE (elem ->> 'id') IS DISTINCT FROM p_attempt_id::text"
    );
  });
});
