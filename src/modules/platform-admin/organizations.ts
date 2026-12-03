/**
 * Read-only platform-admin organization directory.
 *
 * requirePlatformAdmin() runs before the service-role client is used.
 * Tenant membership queries are not used here.
 */
import "server-only";
import { unstable_rethrow } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";
import { OperationalError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { requirePlatformAdmin } from "@/modules/platform-admin/require-platform-admin";

const DIRECTORY_UNAVAILABLE =
  "Platform administration is temporarily unavailable.";
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

const ENTITLEMENT_STATUSES = new Set([
  "active",
  "suspended",
  "expired",
  "pending",
]);

const ACCESS_SOURCES = new Set([
  "pilot_free",
  "manual_grant",
  "trial",
  "paid",
  "none",
]);

export type PlatformOrganizationEntitlementStatus =
  | "active"
  | "suspended"
  | "expired"
  | "pending"
  | "unknown";

export interface PlatformOrganizationOwnerView {
  displayName: string | null;
  email: string | null;
  emailConfirmed: boolean;
  isPrimary: boolean;
}

export interface PlatformOrganizationListItem {
  id: string;
  name: string;
  industry: string | null;
  country: string | null;
  city: string | null;
  createdAt: string;
  updatedAt: string;
  memberCount: number;
  owners: PlatformOrganizationOwnerView[];
  additionalOwnerCount: number;
  entitlementStatus: PlatformOrganizationEntitlementStatus;
  accessSource: string | null;
  deleted: boolean;
  suspended: boolean;
}

export interface PlatformOrganizationDirectory {
  organizations: PlatformOrganizationListItem[];
  page: number;
  pageSize: number;
  total: number;
}

interface OrganizationRow {
  id: string;
  name: string;
  industry: string | null;
  country: string | null;
  city: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

interface EntitlementRow {
  organization_id: string;
  status: string;
  access_source: string;
}

interface MemberCountRow {
  organization_id: string;
  member_count: number | string;
}

interface OwnerRow {
  organization_id: string;
  user_id: string;
  created_at: string;
}

interface ProfileRow {
  id: string;
  display_name: string;
}

interface EmailRow {
  user_id: string;
  email: string | null;
  email_confirmed_at: string | null;
}

type QueryError = { code?: string; message?: string } | null;
type QueryResult<T> = { data: T | null; error: QueryError; count?: number | null };

interface DirectoryClient {
  from: (table: string) => DirectoryQuery;
  rpc: (
    fn: string,
    args: { p_user_ids: string[] }
  ) => Promise<QueryResult<unknown>>;
}

interface DirectoryQuery extends PromiseLike<QueryResult<unknown>> {
  select: (columns: string, options?: { count?: "exact" }) => DirectoryQuery;
  is: (column: string, value: null) => DirectoryQuery;
  in: (column: string, values: string[]) => DirectoryQuery;
  eq: (column: string, value: string) => DirectoryQuery;
  order: (
    column: string,
    options: { ascending: boolean }
  ) => DirectoryQuery;
  range: (from: number, to: number) => DirectoryQuery;
}

export function parseOrganizationListQuery(input: {
  page?: unknown;
  pageSize?: unknown;
}): { page: number; pageSize: number } {
  return {
    page: positiveInt(input.page, 1),
    pageSize: Math.min(
      positiveInt(input.pageSize, DEFAULT_PAGE_SIZE),
      MAX_PAGE_SIZE
    ),
  };
}

export async function listPlatformOrganizations(input?: {
  page?: unknown;
  pageSize?: unknown;
}): Promise<PlatformOrganizationDirectory> {
  await requirePlatformAdmin();
  const query = parseOrganizationListQuery(input ?? {});

  try {
    const admin = createAdminClient() as unknown as DirectoryClient;
    return await loadDirectory(admin, query.page, query.pageSize);
  } catch (error) {
    unstable_rethrow(error);
    if (error instanceof OperationalError) {
      throw error;
    }
    logger.error("Platform organization directory failed", {
      code: "DIRECTORY_FAILED",
    });
    throw new OperationalError(DIRECTORY_UNAVAILABLE);
  }
}

async function loadDirectory(
  admin: DirectoryClient,
  page: number,
  pageSize: number
): Promise<PlatformOrganizationDirectory> {
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;
  const organizationsResult = await admin
    .from("organizations")
    .select(
      "id, name, industry, country, city, created_at, updated_at, deleted_at",
      { count: "exact" }
    )
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(from, to);

  if (organizationsResult.error) {
    failDirectory(organizationsResult.error.code);
  }

  const organizations = asRows<OrganizationRow>(organizationsResult.data);
  const total = organizationsResult.count ?? organizations.length;
  if (organizations.length === 0) {
    return { organizations: [], page, pageSize, total };
  }

  const organizationIds = organizations.map((organization) => organization.id);
  const [entitlementsResult, countsResult, ownersResult] = await Promise.all([
    admin
      .from("organization_entitlements")
      .select("organization_id, status, access_source")
      .in("organization_id", organizationIds),
    admin
      .from("organization_members")
      .select("organization_id, member_count:user_id.count()")
      .in("organization_id", organizationIds),
    admin
      .from("organization_members")
      .select("organization_id, user_id, created_at")
      .eq("role", "owner")
      .in("organization_id", organizationIds),
  ]);

  if (entitlementsResult.error) failDirectory(entitlementsResult.error.code);
  if (countsResult.error) failDirectory(countsResult.error.code);
  if (ownersResult.error) failDirectory(ownersResult.error.code);

  const ownerRows = asRows<OwnerRow>(ownersResult.data);
  const ownerIds = [...new Set(ownerRows.map((owner) => owner.user_id))];
  const profiles = new Map<string, string>();
  const emails = new Map<string, { email: string | null; emailConfirmed: boolean }>();

  if (ownerIds.length > 0) {
    const [profilesResult, emailsResult] = await Promise.all([
      admin.from("profiles").select("id, display_name").in("id", ownerIds),
      admin.rpc("lookup_auth_user_emails", { p_user_ids: ownerIds }),
    ]);
    if (profilesResult.error) failDirectory(profilesResult.error.code);
    if (emailsResult.error) failDirectory(emailsResult.error.code);

    for (const profile of asRows<ProfileRow>(profilesResult.data)) {
      const name = profile.display_name.trim();
      if (name.length > 0) profiles.set(profile.id, name);
    }
    for (const email of asRows<EmailRow>(emailsResult.data)) {
      emails.set(email.user_id, {
        email: normalizeEmail(email.email),
        emailConfirmed:
          typeof email.email_confirmed_at === "string" &&
          email.email_confirmed_at.trim().length > 0,
      });
    }
  }

  const memberCounts = new Map<string, number>();
  for (const row of asRows<MemberCountRow>(countsResult.data)) {
    const count = Number(row.member_count);
    memberCounts.set(
      row.organization_id,
      Number.isFinite(count) && count >= 0 ? count : 0
    );
  }

  const entitlements = new Map<string, EntitlementRow>();
  for (const row of asRows<EntitlementRow>(entitlementsResult.data)) {
    entitlements.set(row.organization_id, row);
  }

  const ownersByOrganization = new Map<string, OwnerRow[]>();
  for (const owner of ownerRows) {
    const current = ownersByOrganization.get(owner.organization_id) ?? [];
    current.push(owner);
    ownersByOrganization.set(owner.organization_id, current);
  }

  return {
    page,
    pageSize,
    total,
    organizations: organizations.map((organization) =>
      toListItem(
        organization,
        memberCounts.get(organization.id) ?? 0,
        ownersByOrganization.get(organization.id) ?? [],
        profiles,
        emails,
        entitlements.get(organization.id) ?? null
      )
    ),
  };
}

function toListItem(
  organization: OrganizationRow,
  memberCount: number,
  owners: OwnerRow[],
  profiles: Map<string, string>,
  emails: Map<string, { email: string | null; emailConfirmed: boolean }>,
  entitlement: EntitlementRow | null
): PlatformOrganizationListItem {
  const ordered = [...owners].sort((left, right) => {
    const created = left.created_at.localeCompare(right.created_at);
    if (created !== 0) return created;
    return left.user_id.localeCompare(right.user_id);
  });
  const ownerViews = ordered.map((owner, index) => {
    const identity = emails.get(owner.user_id);
    return {
      displayName: profiles.get(owner.user_id) ?? null,
      email: identity?.email ?? null,
      emailConfirmed: identity?.emailConfirmed ?? false,
      isPrimary: index === 0,
    };
  });
  const status = entitlementStatus(entitlement?.status);
  const source = entitlementSource(entitlement?.access_source);

  return {
    id: organization.id,
    name: organization.name,
    industry: blankToNull(organization.industry),
    country: blankToNull(organization.country),
    city: blankToNull(organization.city),
    createdAt: organization.created_at,
    updatedAt: organization.updated_at,
    memberCount,
    owners: ownerViews,
    additionalOwnerCount: Math.max(0, ownerViews.length - 1),
    entitlementStatus: status,
    accessSource: source,
    deleted: organization.deleted_at !== null,
    suspended: status === "suspended",
  };
}

function entitlementStatus(
  status: string | undefined
): PlatformOrganizationEntitlementStatus {
  if (status && ENTITLEMENT_STATUSES.has(status)) {
    return status as PlatformOrganizationEntitlementStatus;
  }
  return "unknown";
}

function entitlementSource(source: string | undefined): string | null {
  if (source && ACCESS_SOURCES.has(source)) return source;
  return null;
}

function asRows<T>(data: unknown): T[] {
  return Array.isArray(data) ? (data as T[]) : [];
}

function blankToNull(value: string | null): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeEmail(value: string | null): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim();
  if (email.length === 0 || email.length > 320 || !email.includes("@")) {
    return null;
  }
  return email;
}

function positiveInt(value: unknown, fallback: number): number {
  const raw =
    typeof value === "number"
      ? String(value)
      : typeof value === "string"
        ? value.trim()
        : "";
  if (!/^[1-9]\d*$/.test(raw)) return fallback;
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 1) return fallback;
  return parsed;
}

function failDirectory(code: string | undefined): never {
  logger.error("Platform organization directory failed", {
    code: code && code.length <= 64 ? code : "DIRECTORY_FAILED",
  });
  throw new OperationalError(DIRECTORY_UNAVAILABLE);
}
