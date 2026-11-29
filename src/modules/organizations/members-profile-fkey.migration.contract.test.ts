import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  resolve(
    process.cwd(),
    "supabase/migrations/20261129000001_organization_members_profile_fkey.sql"
  ),
  "utf8"
);

describe("organization_members profile foreign key migration", () => {
  it("links membership user_id to profiles.id and cascades deletes", () => {
    expect(migration).toContain(
      "CONSTRAINT organization_members_user_id_profiles_fkey"
    );
    expect(migration).toContain("FOREIGN KEY (user_id)");
    expect(migration).toContain("REFERENCES public.profiles (id)");
    expect(migration).toContain("ON DELETE CASCADE");
  });

  it("does not rewrite or delete existing rows", () => {
    expect(migration).not.toMatch(/\bUPDATE\b/i);
    expect(migration).not.toMatch(/\bDELETE\s+FROM\b/i);
    expect(migration).not.toMatch(/\bTRUNCATE\b/i);
    expect(migration).not.toMatch(/\bDROP\b/i);
  });

  it("notifies PostgREST to reload the schema cache", () => {
    expect(migration).toContain("NOTIFY pgrst, 'reload schema'");
  });
});
