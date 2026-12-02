import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const foundation = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20260819000001_foundation.sql"),
  "utf8"
);
const companyOnboarding = readFileSync(
  resolve(
    process.cwd(),
    "supabase/migrations/20261201000001_company_onboarding.sql"
  ),
  "utf8"
);
const freeAccess = readFileSync(
  resolve(
    process.cwd(),
    "supabase/migrations/20261202150000_free_access_no_organization_cap.sql"
  ),
  "utf8"
);

/**
 * Organization + owner membership are created once on auth.users INSERT.
 * Email confirmation only updates the existing auth user; it must not create
 * a second organization. Company onboarding replaces handle_new_user in place.
 */
describe("organization provisioning on signup (handle_new_user)", () => {
  it("creates profile, organization, and owner membership in one trigger", () => {
    expect(foundation).toContain("CREATE OR REPLACE FUNCTION public.handle_new_user()");
    expect(foundation).toContain("INSERT INTO public.profiles");
    expect(foundation).toContain("INSERT INTO public.organizations");
    expect(foundation).toContain("INSERT INTO public.organization_members");
    expect(foundation).toContain("VALUES (org_id, NEW.id, 'owner')");
    expect(foundation).toContain("CREATE TRIGGER on_auth_user_created");
    expect(foundation).toContain("AFTER INSERT ON auth.users");
  });

  it("does not provision organizations on UPDATE (confirmation)", () => {
    expect(foundation).not.toMatch(
      /CREATE TRIGGER[\s\S]*AFTER UPDATE ON auth\.users[\s\S]*handle_new_user/i
    );
    expect(companyOnboarding).not.toMatch(
      /CREATE TRIGGER[\s\S]*AFTER UPDATE ON auth\.users/i
    );
  });
});

describe("company onboarding migration contract", () => {
  it("adds nullable company metadata on organizations", () => {
    expect(companyOnboarding).toContain("ADD COLUMN IF NOT EXISTS industry");
    expect(companyOnboarding).toContain("ADD COLUMN IF NOT EXISTS country");
    expect(companyOnboarding).toContain("ADD COLUMN IF NOT EXISTS city");
    expect(companyOnboarding).toContain("ADD COLUMN IF NOT EXISTS website");
    expect(companyOnboarding).toContain("ADD COLUMN IF NOT EXISTS description");
  });

  it("keeps profiles.display_name as personal identity", () => {
    expect(companyOnboarding).toContain("INSERT INTO public.profiles (id, display_name)");
    expect(companyOnboarding).toContain(
      "NULLIF(trim(NEW.raw_user_meta_data->>'full_name'), '')"
    );
    expect(companyOnboarding).toContain(
      "NULLIF(trim(NEW.raw_user_meta_data->>'company_name'), '')"
    );
  });

  it("creates the organization from company_name independently of full_name", () => {
    expect(companyOnboarding).toContain("company := NULLIF(trim(NEW.raw_user_meta_data->>'company_name'), '');");
    expect(companyOnboarding).toContain("INSERT INTO public.organizations (");
    expect(companyOnboarding).toContain("name,");
    expect(companyOnboarding).toContain("industry,");
    expect(companyOnboarding).toContain("VALUES (org_id, NEW.id, 'owner')");
  });

  it("seeds sales profile only when sales metadata is present", () => {
    expect(companyOnboarding).toContain("organization_sales_profiles");
    expect(companyOnboarding).toContain("target_customers");
    expect(companyOnboarding).toContain("offering_summary");
    expect(companyOnboarding).toContain("has_sales_seed");
  });

  it("preserves SECURITY DEFINER and safe search_path", () => {
    expect(companyOnboarding).toContain("SECURITY DEFINER");
    expect(companyOnboarding).toContain("SET search_path = public");
  });

  it("does not introduce a second auth.users trigger", () => {
    expect(companyOnboarding).not.toContain("CREATE TRIGGER on_auth_user_created");
    expect(companyOnboarding).toContain("CREATE OR REPLACE FUNCTION public.handle_new_user()");
  });

  it("later free-access migration auto-grants entitlement on signup", () => {
    expect(freeAccess).toContain("CREATE OR REPLACE FUNCTION public.handle_new_user()");
    expect(freeAccess).toContain("INSERT INTO public.organization_entitlements");
    expect(freeAccess).toContain("'manual_grant'");
    expect(freeAccess).toContain("auto free access on signup");
    expect(freeAccess).not.toContain("CREATE TRIGGER on_auth_user_created");
  });

  it("does not weaken RLS or drop existing policies", () => {
    expect(companyOnboarding).not.toContain("DISABLE ROW LEVEL SECURITY");
    expect(companyOnboarding).not.toContain("DROP POLICY");
    expect(companyOnboarding).not.toContain("DROP TABLE");
  });
});
