import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const actions = readFileSync(
  resolve(process.cwd(), "src/modules/auth/actions.ts"),
  "utf8"
);
const publicSignup = readFileSync(
  resolve(process.cwd(), "src/modules/auth/public-signup.ts"),
  "utf8"
);
const confirmRoute = readFileSync(
  resolve(process.cwd(), "src/app/(auth)/auth/confirm/route.ts"),
  "utf8"
);
const freeAccessMigration = readFileSync(
  resolve(
    process.cwd(),
    "supabase/migrations/20261202150000_free_access_no_organization_cap.sql"
  ),
  "utf8"
);

describe("public signup dual-gate contract", () => {
  it("checks env + database switches before Auth.signUp", () => {
    expect(actions).toContain("isPublicSignupAllowed");
    expect(actions).toContain("await isPublicSignupAllowed()");
    expect(actions.indexOf("isPublicSignupAllowed")).toBeLessThan(
      actions.indexOf("auth.signUp")
    );
    expect(publicSignup).toContain("ALLOW_PUBLIC_SIGNUP");
    expect(publicSignup).toContain("organization_entitlement_pilot_quota");
    expect(publicSignup).toContain("public_signup_enabled");
    expect(publicSignup).toContain("createAdminClient");
  });

  it("does not gate invite confirmation or sign-in on the registration switch", () => {
    expect(confirmRoute).not.toContain("isPublicSignupAllowed");
    expect(confirmRoute).not.toContain("isPublicSignupEnabled");
    expect(confirmRoute).toContain('confirmSuccessPath(parsed.type)');
    expect(actions).toMatch(
      /export async function signInAction[\s\S]*?redirect\("\/dashboard"\);/
    );
    const signInBody = actions.slice(
      actions.indexOf("export async function signInAction"),
      actions.indexOf("export async function signUpAction")
    );
    expect(signInBody).not.toContain("isPublicSignupAllowed");
    expect(signInBody).not.toContain("isPublicSignupEnabled");
  });

  it("does not reintroduce an organization-count cap", () => {
    expect(freeAccessMigration).not.toContain("PILOT_QUOTA_EXHAUSTED");
    expect(freeAccessMigration).not.toContain("admitted_count <= 2");
    expect(freeAccessMigration).toContain("DROP COLUMN IF EXISTS admitted_count");
    expect(publicSignup).not.toContain("admitted_count");
    expect(actions).not.toContain("admitted_count");
  });
});
