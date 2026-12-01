import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const foundation = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20260819000001_foundation.sql"),
  "utf8"
);

/**
 * Organization + owner membership are created once on auth.users INSERT.
 * Email confirmation only updates the existing auth user; it must not create
 * a second organization. This contract guards against adding a second
 * provisioning path in application code or migrations.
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
  });
});
