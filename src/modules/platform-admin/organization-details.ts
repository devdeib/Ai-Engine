/**
 * Read-only platform-admin organization record.
 *
 * requirePlatformAdmin() runs before the service-role client is created.
 * Tenant membership queries are not used here.
 */
import "server-only";
import { unstable_rethrow } from "next/navigation";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { OperationalError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import {
  requirePlatformAdmin,
} from "@/modules/platform-admin/require-platform-admin";
import type { PlatformOrganizationEntitlementStatus } from "@/modules/platform-admin/organizations";

const DETAILS_UNAVAILABLE =
  "Platform administration is temporarily unavailable.";
const MEMBER_LIMIT = 100;
const EVENT_LIMIT = 50;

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
const ACTOR_TYPES = new Set([
  "platform_admin",
  "system",
  "signup",
  "bootstrap",
]);
const MEMBER_ROLES = new Set(["owner", "admin", "agent"]);

const organizationIdSchema = z.string().uuid();

export interface PlatformOrganizationPerson {
  displayName: string | null;
  email: string | null;
  emailConfirmed: boolean;
}

export interface PlatformOrganizationMember extends PlatformOrganizationPerson {
  role: "owner" | "admin" | "agent";
  joinedAt: string;
}

export interface PlatformOrganizationEntitlementDetails {
  status: PlatformOrganizationEntitlementStatus;
  accessSource: string | null;
  expiresAt: string | null;
  suspendedAt: string | null;
  suspendedReason: string | null;
  reactivatedAt: string | null;
  notes: string | null;
  grantedBy: PlatformOrganizationPerson | null;
}

export interface PlatformOrganizationEntitlementEvent {
  action: string;
  actorType: string;
  fromStatus: string | null;
  toStatus: string | null;
  fromAccessSource: string | null;
  toAccessSource: string | null;
  reason: string | null;
  createdAt: string;
}

export interface PlatformOrganizationDetails {
  name: string;
  slug: string;
  industry: string | null;
  country: string | null;
  city: string | null;
  website: string | null;
  description: string | null;
  createdAt: string;
  updatedAt: string;
  deleted: boolean;
  members: PlatformOrganizationMember[];
  memberCount: number;
  membersTruncated: boolean;
  entitlement: PlatformOrganizationEntitlementDetails | null;
  entitlementEvents: PlatformOrganizationEntitlementEvent[];
  entitlementEventCount: number;
  eventsTruncated: boolean;
}

export type PlatformOrganizationDetailsResult =
  | { status: "invalid" }
  | { status: "missing" }
  | { status: "ok"; details: PlatformOrganizationDetails };

interface OrganizationRow {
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
}

interface MemberRow {
  user_id: string;
  role: string;
  created_at: string;
}

interface EntitlementRow {
  status: string;
  access_source: string;
  expires_at: string | null;
  suspended_at: string | null;
  suspended_reason: string | null;
  reactivated_at: string | null;
  granted_by_user_id: string | null;
  notes: string | null;
}

interface EventRow {
  action: string;
  actor_type: string;
  from_status: string | null;
  to_status: string | null;
  from_access_source: string | null;
  to_access_source: string | null;
  reason: string | null;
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

interface CountRow {
  organization_id: string;
  member_count: number | string;
}

type QueryError = { code?: string; message?: string } | null;
type QueryResult<T> = { data: T | null; error: QueryError; count?: number | null };

interface DetailsQuery extends PromiseLike<QueryResult<unknown>> {
  select: (columns: string, options?: { count?: "exact" }) => DetailsQuery;
  eq: (column: string, value: string) => DetailsQuery;
  in: (column: string, values: string[]) => DetailsQuery;
  order: (column: string, options: { ascending: boolean }) => DetailsQuery;
  range: (from: number, to: number) => DetailsQuery;
  maybeSingle: () => Promise<QueryResult<unknown>>;
}

interface DetailsClient {
  from: (table: string) => DetailsQuery;
  rpc: (
    fn: string,
    args: { p_user_ids?: string[]; p_organization_ids?: string[] }
  ) => Promise<QueryResult<unknown>>;
}

export async function getPlatformOrganizationDetails(
  organizationId: string
): Promise<PlatformOrganizationDetailsResult> {
  await requirePlatformAdmin();
  if (!organizationIdSchema.safeParse(organizationId).success) {
    return { status: "invalid" };
  }

  try {
    const admin = createAdminClient() as unknown as DetailsClient;
    return await loadDetails(admin, organizationId);
  } catch (error) {
    unstable_rethrow(error);
    if (error instanceof OperationalError) {
      throw error;
    }
    logger.error("Platform organization details failed", {
      code: "ORGANIZATION_DETAILS_FAILED",
    });
    throw new OperationalError(DETAILS_UNAVAILABLE);
  }
}

async function loadDetails(
  admin: DetailsClient,
  organizationId: string
): Promise<PlatformOrganizationDetailsResult> {
  const organizationResult = await admin
    .from("organizations")
    .select(
      "name, slug, industry, country, city, website, description, created_at, updated_at, deleted_at"
    )
    .eq("id", organizationId)
    .maybeSingle();

  if (organizationResult.error) {
    failDetails(organizationResult.error.code);
  }
  const organization = organizationResult.data as OrganizationRow | null;
  if (!organization) {
    return { status: "missing" };
  }

  const [membersResult, entitlementResult, eventsResult, countsResult] =
    await Promise.all([
      admin
        .from("organization_members")
        .select("user_id, role, created_at")
        .eq("organization_id", organizationId)
        .order("created_at", { ascending: true })
        .order("user_id", { ascending: true })
        .range(0, MEMBER_LIMIT - 1),
      admin
        .from("organization_entitlements")
        .select(
          "status, access_source, expires_at, suspended_at, suspended_reason, reactivated_at, granted_by_user_id, notes"
        )
        .eq("organization_id", organizationId)
        .maybeSingle(),
      admin
        .from("organization_entitlement_events")
        .select(
          "action, actor_type, from_status, to_status, from_access_source, to_access_source, reason, created_at",
          { count: "exact" }
        )
        .eq("organization_id", organizationId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(0, EVENT_LIMIT - 1),
      admin.rpc("lookup_organization_member_counts", {
        p_organization_ids: [organizationId],
      }),
    ]);

  if (membersResult.error) failDetails(membersResult.error.code);
  if (entitlementResult.error) failDetails(entitlementResult.error.code);
  if (eventsResult.error) failDetails(eventsResult.error.code);
  if (countsResult.error) failDetails(countsResult.error.code);

  const memberRows = asRows<MemberRow>(membersResult.data).filter((member) =>
    MEMBER_ROLES.has(member.role)
  );
  const entitlement = entitlementResult.data as EntitlementRow | null;
  const identityIds = [
    ...new Set(
      [
        ...memberRows.map((member) => member.user_id),
        entitlement?.granted_by_user_id ?? null,
      ].filter((id): id is string => typeof id === "string" && id.length > 0)
    ),
  ];

  const profiles = new Map<string, string>();
  const emails = new Map<string, { email: string | null; emailConfirmed: boolean }>();
  if (identityIds.length > 0) {
    const [profilesResult, emailsResult] = await Promise.all([
      admin.from("profiles").select("id, display_name").in("id", identityIds),
      admin.rpc("lookup_auth_user_emails", { p_user_ids: identityIds }),
    ]);
    if (profilesResult.error) failDetails(profilesResult.error.code);
    if (emailsResult.error) failDetails(emailsResult.error.code);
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

  const memberCount = readMemberCount(countsResult.data, organizationId);
  const eventCount = eventsResult.count ?? asRows<EventRow>(eventsResult.data).length;
  const events = asRows<EventRow>(eventsResult.data)
    .map(toEvent)
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt));

  return {
    status: "ok",
    details: {
      name: organization.name,
      slug: organization.slug,
      industry: blankToNull(organization.industry),
      country: blankToNull(organization.country),
      city: blankToNull(organization.city),
      website: blankToNull(organization.website),
      description: blankToNull(organization.description),
      createdAt: organization.created_at,
      updatedAt: organization.updated_at,
      deleted: organization.deleted_at !== null,
      members: memberRows
        .map((member) => toMember(member, profiles, emails))
        .sort(compareMembers),
      memberCount,
      membersTruncated: memberCount > memberRows.length,
      entitlement: entitlement ? toEntitlement(entitlement, profiles, emails) : null,
      entitlementEvents: events,
      entitlementEventCount: eventCount,
      eventsTruncated: eventCount > events.length,
    },
  };
}

function toMember(
  member: MemberRow,
  profiles: Map<string, string>,
  emails: Map<string, { email: string | null; emailConfirmed: boolean }>
): PlatformOrganizationMember {
  const identity = emails.get(member.user_id);
  return {
    displayName: profiles.get(member.user_id) ?? null,
    email: identity?.email ?? null,
    emailConfirmed: identity?.emailConfirmed ?? false,
    role: member.role as PlatformOrganizationMember["role"],
    joinedAt: member.created_at,
  };
}

function toEntitlement(
  entitlement: EntitlementRow,
  profiles: Map<string, string>,
  emails: Map<string, { email: string | null; emailConfirmed: boolean }>
): PlatformOrganizationEntitlementDetails {
  const grantedById = entitlement.granted_by_user_id;
  const identity = grantedById ? emails.get(grantedById) : undefined;
  return {
    status: entitlementStatus(entitlement.status),
    accessSource: entitlementSource(entitlement.access_source),
    expiresAt: entitlement.expires_at,
    suspendedAt: entitlement.suspended_at,
    suspendedReason: blankToNull(entitlement.suspended_reason),
    reactivatedAt: entitlement.reactivated_at,
    notes: blankToNull(entitlement.notes),
    grantedBy: grantedById
      ? {
          displayName: profiles.get(grantedById) ?? null,
          email: identity?.email ?? null,
          emailConfirmed: identity?.emailConfirmed ?? false,
        }
      : null,
  };
}

function toEvent(event: EventRow): PlatformOrganizationEntitlementEvent {
  return {
    action: event.action,
    actorType: ACTOR_TYPES.has(event.actor_type) ? event.actor_type : "unknown",
    fromStatus: knownStatus(event.from_status),
    toStatus: knownStatus(event.to_status),
    fromAccessSource: knownSource(event.from_access_source),
    toAccessSource: knownSource(event.to_access_source),
    reason: blankToNull(event.reason),
    createdAt: event.created_at,
  };
}

function compareMembers(
  left: PlatformOrganizationMember,
  right: PlatformOrganizationMember
): number {
  const rank = roleRank(left.role) - roleRank(right.role);
  if (rank !== 0) return rank;
  return left.joinedAt.localeCompare(right.joinedAt);
}

function roleRank(role: PlatformOrganizationMember["role"]): number {
  if (role === "owner") return 0;
  if (role === "admin") return 1;
  return 2;
}

function readMemberCount(data: unknown, organizationId: string): number {
  const row = asRows<CountRow>(data).find(
    (item) => item.organization_id === organizationId
  );
  const count = Number(row?.member_count ?? 0);
  return Number.isFinite(count) && count >= 0 ? count : 0;
}

function entitlementStatus(status: string): PlatformOrganizationEntitlementStatus {
  if (ENTITLEMENT_STATUSES.has(status)) {
    return status as PlatformOrganizationEntitlementStatus;
  }
  return "unknown";
}

function entitlementSource(source: string): string | null {
  return ACCESS_SOURCES.has(source) ? source : null;
}

function knownStatus(status: string | null): string | null {
  if (!status) return null;
  return ENTITLEMENT_STATUSES.has(status) ? status : null;
}

function knownSource(source: string | null): string | null {
  if (!source) return null;
  return ACCESS_SOURCES.has(source) ? source : null;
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

function failDetails(code: string | undefined): never {
  logger.error("Platform organization details failed", {
    code: code && code.length <= 64 ? code : "ORGANIZATION_DETAILS_FAILED",
  });
  throw new OperationalError(DETAILS_UNAVAILABLE);
}
