import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const root = process.cwd();

function read(path: string): string {
  return readFileSync(resolve(root, path), "utf8");
}

function walk(dir: string): string[] {
  const entries = readdirSync(dir);
  const files: string[] = [];
  for (const entry of entries) {
    const path = join(dir, entry);
    const stat = statSync(path);
    if (stat.isDirectory()) {
      files.push(...walk(path));
      continue;
    }
    if (/\.(ts|tsx)$/.test(entry)) {
      files.push(path);
    }
  }
  return files;
}

function isClientModule(source: string): boolean {
  return /(^|\n)\s*["']use client["'];/.test(source);
}

const migration = read(
  "supabase/migrations/20261202161821_platform_admin_bootstrap.sql"
);
const bootstrapSource = read("src/modules/platform-admin/bootstrap.ts");
const requireSource = read(
  "src/modules/platform-admin/require-platform-admin.ts"
);
const envServer = read("src/lib/env.server.ts");
const envPublic = read("src/lib/env.ts");
const envExample = read(".env.example");
const adminClient = read("src/lib/supabase/admin.ts");
const authActions = read("src/modules/auth/actions.ts");
const publicSignup = read("src/modules/auth/public-signup.ts");

function functionBody(source: string, name: string): string {
  const start = source.indexOf(`CREATE OR REPLACE FUNCTION public.${name}`);
  expect(start).toBeGreaterThanOrEqual(0);
  const next = source.indexOf("\n-- ---------------------------------------------------------------------------", start + 1);
  return source.slice(start, next === -1 ? source.length : next);
}

describe("bootstrap_first_platform_admin SQL contract", () => {
  const body = functionBody(migration, "bootstrap_first_platform_admin");

  it("restricts execution to service_role", () => {
    expect(migration).toContain("SECURITY DEFINER");
    expect(migration).toContain("SET search_path = pg_catalog, pg_temp");
    expect(body).not.toContain("SET search_path = pg_catalog, public");
    expect(migration).toContain(
      "REVOKE ALL ON FUNCTION public.bootstrap_first_platform_admin(UUID) FROM PUBLIC;"
    );
    expect(migration).toContain(
      "REVOKE ALL ON FUNCTION public.bootstrap_first_platform_admin(UUID) FROM anon;"
    );
    expect(migration).toContain(
      "REVOKE ALL ON FUNCTION public.bootstrap_first_platform_admin(UUID) FROM authenticated;"
    );
    const grantLines = migration
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.startsWith("GRANT "));
    expect(grantLines).toEqual([
      "GRANT EXECUTE ON FUNCTION public.bootstrap_first_platform_admin(UUID) TO service_role;",
    ]);
  });

  it("removes direct service_role writes and keeps the admin read", () => {
    expect(migration).toContain(
      "REVOKE INSERT, UPDATE, DELETE ON TABLE public.platform_admins FROM service_role;"
    );
    expect(migration).toContain(
      "REVOKE INSERT, UPDATE, DELETE ON TABLE public.platform_admin_events FROM service_role;"
    );
    expect(migration).not.toMatch(/REVOKE\s+SELECT/i);
    expect(migration).not.toMatch(
      /REVOKE\s+ALL\s+ON\s+TABLE\s+public\.platform_admins\s+FROM\s+service_role/i
    );
    expect(migration).not.toMatch(/GRANT\s+(SELECT,\s*)?(INSERT|UPDATE|DELETE)/i);
    expect(migration).not.toContain("CREATE POLICY");
    expect(migration).not.toContain("DISABLE ROW LEVEL SECURITY");
    expect(migration).not.toContain("organization_members");
  });

  it("writes the admin row and the bootstrap audit event in one transaction", () => {
    const insertAdmin = body.indexOf("INSERT INTO public.platform_admins");
    const insertEvent = body.indexOf("INSERT INTO public.platform_admin_events");
    const successReturn = body.lastIndexOf("'idempotent', false");
    expect(body).toContain("pg_catalog.pg_advisory_xact_lock");
    expect(body).not.toContain("COMMIT");
    expect(insertAdmin).toBeGreaterThan(0);
    expect(insertEvent).toBeGreaterThan(insertAdmin);
    expect(successReturn).toBeGreaterThan(insertEvent);
    expect(body).toContain("'bootstrap'");
    expect(body).toContain("created_by_user_id");
    const eventValues = body.slice(insertEvent, successReturn);
    expect(eventValues).toContain("p_user_id");
    expect(eventValues.match(/p_user_id/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it("cannot add a second administrator or a duplicate audit event", () => {
    const countLookup = body.indexOf("SELECT COUNT(*)::integer");
    const singleRowLookup = body.indexOf("SELECT user_id");
    const limitOne = body.indexOf("LIMIT 1");
    const idempotent = body.indexOf("v_count = 1 AND v_existing = p_user_id");
    const insertAdmin = body.indexOf("INSERT INTO public.platform_admins");
    expect(body).not.toMatch(/MIN\s*\(\s*user_id\s*\)/i);
    expect(countLookup).toBeGreaterThan(0);
    expect(singleRowLookup).toBeGreaterThan(countLookup);
    expect(limitOne).toBeGreaterThan(singleRowLookup);
    expect(body.slice(countLookup, singleRowLookup)).toContain("v_count = 1 THEN");
    expect(idempotent).toBeGreaterThan(limitOne);
    expect(idempotent).toBeLessThan(insertAdmin);
    expect(body.slice(idempotent, insertAdmin)).toContain("'idempotent', true");
    expect(body.slice(idempotent, insertAdmin)).not.toContain("INSERT INTO");
    expect(body).toContain("ALREADY_BOOTSTRAPPED");
    expect(body).toContain("v_count <> 0");
    expect(body).toContain("FROM auth.users");
    expect(body).toContain("FROM public.platform_admins");
    expect(body).toContain("INSERT INTO public.platform_admin_events");
  });
});

describe("PostgreSQL 15 execution harness", () => {
  const workflow = read(".github/workflows/platform-admin-bootstrap-pg15.yml");
  const runner = read("supabase/tests/platform_admin_bootstrap/run.sh");

  it("runs the real migration on an ephemeral PostgreSQL 15 service", () => {
    expect(workflow).toContain("image: postgres:15");
    expect(workflow).toContain("zeus_bootstrap_test");
    expect(workflow).toContain("supabase/tests/platform_admin_bootstrap/run.sh");
    expect(workflow).not.toContain("supabase.co");
    expect(runner).toContain(
      "supabase/migrations/20261202161821_platform_admin_bootstrap.sql"
    );
    expect(runner).toContain("forced event failure");
    expect(runner).toContain("pg_locks");
  });
});

describe("platform admin application contract", () => {
  it("authorizes only the session user against platform_admins", () => {
    expect(requireSource).toContain("export const requirePlatformAdmin = cache(");
    expect(requireSource).toContain('import { cache } from "react"');
    expect(requireSource).not.toContain("unstable_cache");
    expect(requireSource).not.toContain("revalidateTag");
    expect(requireSource).not.toContain("revalidatePath");
    expect(requireSource).toContain("await createClient()");
    expect(requireSource).toContain("unstable_rethrow(error)");
    expect(requireSource).toContain("CLIENT_CONSTRUCTION_FAILED");
    expect(requireSource).toContain("auth.getUser()");
    expect(requireSource).toContain('.from("platform_admins")');
    expect(requireSource).toContain('.eq("user_id", user.id)');
    expect(requireSource).toContain("new OperationalError(");
    expect(requireSource).toContain(
      "Platform administration is temporarily unavailable."
    );
    expect(requireSource).not.toContain("organization_members");
    expect(requireSource).not.toContain(".insert(");
    expect(requireSource).not.toContain(".update(");
    expect(requireSource).not.toContain(".delete(");
    expect(requireSource).toContain('import "server-only"');
    const lookupBranch = requireSource.slice(
      requireSource.indexOf("if (lookupError)"),
      requireSource.indexOf("if (!row")
    );
    expect(lookupBranch).toContain("OperationalError");
    expect(lookupBranch).not.toContain("AuthorizationError");
  });

  it("bootstraps only through the RPC and ignores client identity fields", () => {
    expect(bootstrapSource).toContain('"use server"');
    expect(bootstrapSource).toContain('import "server-only"');
    expect(bootstrapSource).toContain("bootstrap_first_platform_admin");
    expect(bootstrapSource).toContain("p_user_id: user.id");
    expect(bootstrapSource).not.toContain(".insert(");
    expect(bootstrapSource).not.toContain(".from(");
    expect(bootstrapSource).not.toContain("platform_admin_events");
    expect(bootstrapSource).not.toContain("organization_members");
    expect(bootstrapSource).not.toContain("actor_type");
    expect(bootstrapSource).not.toContain("actorType");
    expect(bootstrapSource).not.toContain("formData.get");
    expect(bootstrapSource).not.toContain("_input.");
  });

  it("does not add a public bootstrap route or change signup", () => {
    const appFiles = walk(resolve(root, "src/app")).filter(
      (file) => !/\.test\.(ts|tsx)$/.test(file)
    );
    for (const file of appFiles) {
      const source = readFileSync(file, "utf8");
      const normalized = file.replaceAll("\\", "/");
      const isBootstrapPage = normalized.endsWith("/admin/bootstrap/page.tsx");
      const isAdminConsole =
        normalized.includes("/admin/(console)/") &&
        (normalized.endsWith("/page.tsx") || normalized.endsWith("/layout.tsx"));
      if (!isBootstrapPage) {
        expect(source).not.toContain("bootstrapFirstPlatformAdmin");
        expect(source).not.toContain("bootstrap_first_platform_admin");
      }
      if (isAdminConsole) {
        expect(source).toContain("guardPlatformAdminPage");
        expect(source).not.toContain("@/lib/supabase/admin");
        expect(source).not.toContain("createAdminClient");
      } else {
        expect(source).not.toContain("requirePlatformAdmin");
        expect(source).not.toContain("guardPlatformAdminPage");
      }
      if (normalized.includes("/api/")) {
        expect(source).not.toContain("bootstrapFirstPlatformAdmin");
        expect(source).not.toContain("requirePlatformAdmin");
        expect(source).not.toContain("guardPlatformAdminPage");
      }
      if (isClientModule(source)) {
        expect(source).not.toContain("requirePlatformAdmin");
        expect(source).not.toContain("guardPlatformAdminPage");
        expect(source).not.toContain("@/lib/supabase/admin");
      }
    }
    const bootstrapPage = read("src/app/admin/bootstrap/page.tsx");
    expect(bootstrapPage).not.toContain("bootstrapFirstPlatformAdmin(");
    expect(bootstrapPage).not.toContain("organization_members");
    const bootstrapForm = read("src/app/admin/bootstrap/bootstrap-form.tsx");
    expect(bootstrapForm).toContain('method="post"');
    expect(bootstrapForm).not.toContain("userId");
    expect(bootstrapForm).not.toContain("@/lib/supabase/admin");
    expect(bootstrapForm).not.toContain("@/lib/env.server");
    expect(authActions).not.toContain("bootstrap_first_platform_admin");
    expect(authActions).not.toContain("requirePlatformAdmin");
    expect(publicSignup).not.toContain("platform_admins");
    expect(publicSignup).toContain("isPublicSignupAllowed");
  });

  it("keeps the service-role client and bootstrap email off the client bundle", () => {
    expect(adminClient).toContain('import "server-only"');
    expect(envServer).toContain('import "server-only"');
    expect(envServer).toContain("PLATFORM_ADMIN_BOOTSTRAP_EMAIL");
    expect(envServer).toContain(
      "PLATFORM_ADMIN_BOOTSTRAP_EMAIL must be a valid email when set"
    );
    expect(envPublic).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
    expect(envPublic).not.toContain("PLATFORM_ADMIN_BOOTSTRAP_EMAIL");

    const publicLines = envExample
      .split("\n")
      .filter((line) => line.includes("NEXT_PUBLIC_"));
    for (const line of publicLines) {
      expect(line).not.toContain("SERVICE_ROLE");
      expect(line).not.toContain("BOOTSTRAP");
      expect(line).not.toContain("PLATFORM_ADMIN");
    }
    expect(envExample).toContain("# PLATFORM_ADMIN_BOOTSTRAP_EMAIL=");
    expect(envExample).not.toMatch(/^PLATFORM_ADMIN_BOOTSTRAP_EMAIL=\S+/m);

    const sourceFiles = walk(resolve(root, "src"));
    const clientImporters: string[] = [];
    for (const file of sourceFiles) {
      const source = readFileSync(file, "utf8");
      if (!isClientModule(source)) {
        continue;
      }
      if (
        source.includes("@/lib/supabase/admin") ||
        source.includes("@/lib/env.server") ||
        source.includes("SUPABASE_SERVICE_ROLE_KEY") ||
        source.includes("PLATFORM_ADMIN_BOOTSTRAP_EMAIL") ||
        source.includes("requirePlatformAdmin") ||
        source.includes("guardPlatformAdminPage")
      ) {
        clientImporters.push(file);
      }
    }
    expect(clientImporters).toEqual([]);
  });
});
