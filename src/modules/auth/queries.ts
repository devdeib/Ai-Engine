/**
 * Server-side authentication queries.
 * Returns typed, validated user and session data.
 * All functions require a server-side Supabase client.
 */
import "server-only";
import { cookies } from "next/headers";
import { unstable_rethrow } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { AuthenticationError, TenantAccessError } from "@/lib/errors";
import type { Profile, OrganizationWithRole } from "@/lib/db/types";
import { assertOrganizationEntitlement } from "@/modules/entitlements/enforce";
import {
  resolveCurrentOrganization,
  CURRENT_ORGANIZATION_COOKIE,
} from "@/modules/organizations/current-organization";

/**
 * Returns the currently authenticated user, or null if not signed in.
 * Safe to call from Server Components; does not throw.
 */
export async function getCurrentUser() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user;
}

/**
 * Returns the currently authenticated user.
 * Throws AuthenticationError if not signed in.
 * Use in API routes and server actions that require authentication.
 */
export async function requireUser() {
  const user = await getCurrentUser();
  if (!user) {
    throw new AuthenticationError();
  }
  return user;
}

/**
 * Returns the user's profile row from the profiles table.
 * Throws if the user is not authenticated or the profile does not exist.
 */
export async function getCurrentProfile(): Promise<Profile> {
  const supabase = await createClient();
  const user = await requireUser();

  const { data, error } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", user.id)
    .single();

  if (error || !data) {
    throw new AuthenticationError("User profile not found");
  }

  return data;
}

/**
 * Returns all organizations the authenticated user is a member of,
 * including their role in each.
 */
export async function getUserOrganizations(): Promise<OrganizationWithRole[]> {
  const supabase = await createClient();
  const user = await requireUser();

  const { data, error } = await supabase
    .from("organization_members")
    .select(
      `
      role,
      organizations (
        id,
        name,
        slug,
        industry,
        country,
        city,
        website,
        description,
        created_at,
        updated_at,
        deleted_at
      )
    `
    )
    .eq("user_id", user.id);

  if (error) {
    throw new Error(`Failed to fetch organizations: ${error.message}`);
  }

  type MemberWithOrg = {
    role: string;
    organizations: {
      id: string;
      name: string;
      slug: string;
      industry: string | null;
      country: string | null;
      city: string | null;
      website: string | null;
      description: string | null;
      created_at: string;
      updated_at: string;
      deleted_at: string | null;
    } | null;
  };

  return ((data ?? []) as MemberWithOrg[])
    .filter((row) => row.organizations !== null && row.organizations.deleted_at === null)
    .map((row) => ({
      ...(row.organizations as NonNullable<MemberWithOrg["organizations"]>),
      role: row.role as import("@/lib/db/types").MemberRole,
    }));
}

export interface OrganizationResolution {
  current: OrganizationWithRole | null;
  accessible: OrganizationWithRole[];
  accessDenied: boolean;
}

/**
 * Keeps memberships that pass the shared entitlement check.
 * A denial removes only that organization. A lookup failure fails closed.
 * The cookie is not an input: an id the user does not belong to is never checked.
 */
async function selectAccessibleOrganizations(
  organizations: OrganizationWithRole[]
): Promise<OrganizationWithRole[]> {
  const checks = await Promise.all(
    organizations.map(async (organization) => {
      try {
        await assertOrganizationEntitlement(organization.id);
        return organization;
      } catch (error) {
        unstable_rethrow(error);
        if (error instanceof TenantAccessError) {
          return null;
        }
        throw error;
      }
    })
  );

  return checks.filter(
    (organization): organization is OrganizationWithRole => organization !== null
  );
}

/**
 * Resolves the dashboard workspace from memberships the caller already holds.
 * The current-organization cookie selects among organizations that pass
 * assertOrganizationEntitlement. It cannot add an organization.
 */
export async function getOrganizationResolution(
  organizations?: OrganizationWithRole[]
): Promise<OrganizationResolution> {
  const memberships = organizations ?? (await getUserOrganizations());
  const accessible = await selectAccessibleOrganizations(memberships);
  const cookieStore = await cookies();
  const preferredId = cookieStore.get(CURRENT_ORGANIZATION_COOKIE)?.value ?? null;

  return {
    current: resolveCurrentOrganization(accessible, preferredId),
    accessible,
    accessDenied: memberships.length > 0 && accessible.length === 0,
  };
}

/**
 * Returns the workspace the dashboard should load: an accessible cookie
 * selection if valid, otherwise a business org instead of a personal
 * signup workspace. Organizations that fail entitlement are omitted.
 */
export async function getCurrentOrganization(
  organizations?: OrganizationWithRole[]
): Promise<OrganizationWithRole | null> {
  const resolution = await getOrganizationResolution(organizations);
  return resolution.current;
}
