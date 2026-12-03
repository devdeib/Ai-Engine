/**
 * Read-only platform-admin audit feed.
 *
 * Combines platform_admin_events and organization_entitlement_events.
 * requirePlatformAdmin() runs before the service-role client is created.
 */
import "server-only";
import { unstable_rethrow } from "next/navigation";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { OperationalError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { requirePlatformAdmin } from "@/modules/platform-admin/require-platform-admin";

const AUDIT_UNAVAILABLE = "Platform administration is temporarily unavailable.";
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;
const MAX_WINDOW = 1000;
export const PLATFORM_SENTINEL_ORGANIZATION_ID =
  "00000000-0000-0000-0000-000000000000";

const SOURCES = new Set(["platform_admin", "organization_entitlement"]);
const ACTOR_TYPES = new Set(["platform_admin", "system", "signup", "bootstrap"]);
const ACTIONS = new Set([
  "bootstrap",
  "grant_admin",
  "revoke_admin",
  "backfill_active",
  "pilot_admit",
  "grant_manual",
  "provision_pending",
  "revoke_pilot",
  "revoke_grant",
  "suspend",
  "reactivate",
  "set_public_signup_enabled",
  "free_access_backfill",
  "free_access_normalization",
  "provision_organization_as_admin",
]);

const organizationIdSchema = z.string().uuid();

/** Last page whose fetch window stays within MAX_WINDOW rows per source. */
export function maximumAccessibleAuditPage(pageSize: number): number {
  const size = Math.min(Math.max(pageSize, 1), MAX_PAGE_SIZE);
  return Math.max(1, Math.floor(MAX_WINDOW / size));
}

/** Page count the log can actually open, given the total and the fetch window. */
export function accessibleAuditPageCount(total: number, pageSize: number): number {
  const size = Math.min(Math.max(pageSize, 1), MAX_PAGE_SIZE);
  const byTotal = Math.max(1, Math.ceil(Math.max(total, 0) / size));
  return Math.min(byTotal, maximumAccessibleAuditPage(size));
}

export interface PlatformAuditFilters {
  source: "platform_admin" | "organization_entitlement" | null;
  actorType: "platform_admin" | "system" | "signup" | "bootstrap" | null;
  action: string | null;
  organizationId: string | null;
}

interface PlatformAuditIdentity {
  displayName: string | null;
  email: string | null;
  emailConfirmed: boolean;
}

export interface PlatformAdminAuditEvent {
  id: string;
  source: "platform_admin";
  action: string;
  createdAt: string;
  actorType: "platform_admin";
  actor: PlatformAuditIdentity | null;
  target: PlatformAuditIdentity | null;
}

export interface OrganizationEntitlementAuditEvent {
  id: string;
  source: "organization_entitlement";
  action: string;
  createdAt: string;
  actorType: string;
  actor: PlatformAuditIdentity | null;
  organizationName: string | null;
  platformLevel: boolean;
  fromStatus: string | null;
  toStatus: string | null;
  fromAccessSource: string | null;
  toAccessSource: string | null;
  reason: string | null;
}

export type PlatformAuditEvent =
  | PlatformAdminAuditEvent
  | OrganizationEntitlementAuditEvent;

export interface PlatformAuditLog {
  events: PlatformAuditEvent[];
  page: number;
  pageSize: number;
  total: number;
  /** Last page the bounded fetch window can serve. Never larger than the total requires. */
  accessiblePageCount: number;
  filters: PlatformAuditFilters;
}

interface PlatformAdminEventRow {
  id: string;
  actor_user_id: string | null;
  action: string;
  target_user_id: string;
  created_at: string;
}

interface EntitlementEventRow {
  id: string;
  organization_id: string;
  actor_type: string;
  actor_user_id: string | null;
  action: string;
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

interface OrganizationNameRow {
  id: string;
  name: string;
}

type QueryError = { code?: string; message?: string } | null;
type QueryResult<T> = { data: T | null; error: QueryError; count?: number | null };

interface AuditQuery extends PromiseLike<QueryResult<unknown>> {
  select: (columns: string, options?: { count?: "exact" }) => AuditQuery;
  eq: (column: string, value: string) => AuditQuery;
  in: (column: string, values: string[]) => AuditQuery;
  order: (column: string, options: { ascending: boolean }) => AuditQuery;
  range: (from: number, to: number) => AuditQuery;
}

interface AuditClient {
  from: (table: string) => AuditQuery;
  rpc: (
    fn: string,
    args: { p_user_ids: string[] }
  ) => Promise<QueryResult<unknown>>;
}

interface DraftEvent {
  id: string;
  createdAt: string;
  event: PlatformAuditEvent;
  actorUserId: string | null;
  targetUserId: string | null;
  organizationId: string | null;
}

export function parseAuditLogQuery(input: {
  page?: unknown;
  pageSize?: unknown;
  source?: unknown;
  actorType?: unknown;
  action?: unknown;
  organizationId?: unknown;
}): {
  page: number;
  pageSize: number;
  filters: PlatformAuditFilters;
  organizationIdInvalid: boolean;
} {
  const pageSize = Math.min(positiveInt(input.pageSize, DEFAULT_PAGE_SIZE), MAX_PAGE_SIZE);
  const maxPage = maximumAccessibleAuditPage(pageSize);
  const source = oneOf(input.source, SOURCES);
  const actorType = oneOf(input.actorType, ACTOR_TYPES);
  const action = oneOf(input.action, ACTIONS);
  const organizationId =
    typeof input.organizationId === "string" && input.organizationId.trim().length > 0
      ? input.organizationId.trim()
      : null;
  const organizationIdInvalid =
    organizationId !== null && !organizationIdSchema.safeParse(organizationId).success;

  return {
    page: Math.min(positiveInt(input.page, 1), maxPage),
    pageSize,
    filters: {
      source:
        source === "platform_admin" || source === "organization_entitlement"
          ? source
          : null,
      actorType:
        actorType === "platform_admin" ||
        actorType === "system" ||
        actorType === "signup" ||
        actorType === "bootstrap"
          ? actorType
          : null,
      action,
      organizationId: organizationIdInvalid ? null : organizationId,
    },
    organizationIdInvalid,
  };
}

export async function listPlatformAuditEvents(input?: {
  page?: unknown;
  pageSize?: unknown;
  source?: unknown;
  actorType?: unknown;
  action?: unknown;
  organizationId?: unknown;
}): Promise<PlatformAuditLog> {
  await requirePlatformAdmin();
  const query = parseAuditLogQuery(input ?? {});
  if (query.organizationIdInvalid) {
    return {
      events: [],
      page: query.page,
      pageSize: query.pageSize,
      total: 0,
      accessiblePageCount: 1,
      filters: query.filters,
    };
  }

  try {
    const admin = createAdminClient() as unknown as AuditClient;
    return await loadAuditLog(admin, query.page, query.pageSize, query.filters);
  } catch (error) {
    unstable_rethrow(error);
    if (error instanceof OperationalError) {
      throw error;
    }
    logger.error("Platform audit log failed", { code: "AUDIT_LOG_FAILED" });
    throw new OperationalError(AUDIT_UNAVAILABLE);
  }
}

async function loadAuditLog(
  admin: AuditClient,
  page: number,
  pageSize: number,
  filters: PlatformAuditFilters
): Promise<PlatformAuditLog> {
  const offset = (page - 1) * pageSize;
  const window = offset + pageSize;
  const includePlatform = filters.source !== "organization_entitlement"
    && filters.actorType !== "system"
    && filters.actorType !== "signup"
    && filters.actorType !== "bootstrap"
    && filters.organizationId === null;
  const includeEntitlements = filters.source !== "platform_admin";

  const [platformResult, entitlementResult] = await Promise.all([
    includePlatform
      ? boundedEvents(admin, "platform_admin_events", window, filters, "platform")
      : Promise.resolve({ data: [], error: null, count: 0 }),
    includeEntitlements
      ? boundedEvents(admin, "organization_entitlement_events", window, filters, "entitlement")
      : Promise.resolve({ data: [], error: null, count: 0 }),
  ]);

  if (platformResult.error) failAudit(platformResult.error.code);
  if (entitlementResult.error) failAudit(entitlementResult.error.code);

  const drafts = [
    ...asRows<PlatformAdminEventRow>(platformResult.data).map(draftPlatformEvent),
    ...asRows<EntitlementEventRow>(entitlementResult.data).map(draftEntitlementEvent),
  ].sort(compareDrafts);
  const pageDrafts = drafts.slice(offset, offset + pageSize);
  const identities = await loadIdentities(admin, pageDrafts);

  const total = (platformResult.count ?? 0) + (entitlementResult.count ?? 0);
  return {
    page,
    pageSize,
    total,
    accessiblePageCount: accessibleAuditPageCount(total, pageSize),
    filters,
    events: pageDrafts.map((draft) => hydrate(draft, identities)),
  };
}

async function boundedEvents(
  admin: AuditClient,
  table: "platform_admin_events" | "organization_entitlement_events",
  window: number,
  filters: PlatformAuditFilters,
  kind: "platform" | "entitlement"
): Promise<QueryResult<unknown>> {
  let query = admin
    .from(table)
    .select(kind === "platform" ? platformColumns() : entitlementColumns(), {
      count: "exact",
    });
  if (filters.action) {
    query = query.eq("action", filters.action);
  }
  if (kind === "entitlement" && filters.actorType) {
    query = query.eq("actor_type", filters.actorType);
  }
  if (kind === "entitlement" && filters.organizationId) {
    query = query.eq("organization_id", filters.organizationId);
  }
  return query
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(0, window - 1);
}

function platformColumns(): string {
  return "id, actor_user_id, action, target_user_id, created_at";
}

function entitlementColumns(): string {
  return "id, organization_id, actor_type, actor_user_id, action, from_status, to_status, from_access_source, to_access_source, reason, created_at";
}

function draftPlatformEvent(row: PlatformAdminEventRow): DraftEvent {
  return {
    id: row.id,
    createdAt: row.created_at,
    actorUserId: row.actor_user_id,
    targetUserId: row.target_user_id,
    organizationId: null,
    event: {
      id: row.id,
      source: "platform_admin",
      action: row.action,
      createdAt: row.created_at,
      actorType: "platform_admin",
      actor: null,
      target: null,
    },
  };
}

function draftEntitlementEvent(row: EntitlementEventRow): DraftEvent {
  const platformLevel = row.organization_id === PLATFORM_SENTINEL_ORGANIZATION_ID;
  return {
    id: row.id,
    createdAt: row.created_at,
    actorUserId: row.actor_user_id,
    targetUserId: null,
    organizationId: platformLevel ? null : row.organization_id,
    event: {
      id: row.id,
      source: "organization_entitlement",
      action: row.action,
      createdAt: row.created_at,
      actorType: ACTOR_TYPES.has(row.actor_type) ? row.actor_type : "unknown",
      actor: null,
      organizationName: null,
      platformLevel,
      fromStatus: blankToNull(row.from_status),
      toStatus: blankToNull(row.to_status),
      fromAccessSource: blankToNull(row.from_access_source),
      toAccessSource: blankToNull(row.to_access_source),
      reason: blankToNull(row.reason),
    },
  };
}

function compareDrafts(left: DraftEvent, right: DraftEvent): number {
  const time = right.createdAt.localeCompare(left.createdAt);
  if (time !== 0) return time;
  return right.id.localeCompare(left.id);
}

async function loadIdentities(
  admin: AuditClient,
  drafts: DraftEvent[]
): Promise<{
  profiles: Map<string, string>;
  emails: Map<string, { email: string | null; emailConfirmed: boolean }>;
  organizations: Map<string, string>;
}> {
  const userIds = [
    ...new Set(
      drafts
        .flatMap((draft) => [draft.actorUserId, draft.targetUserId])
        .filter((id): id is string => typeof id === "string" && id.length > 0)
    ),
  ];
  const organizationIds = [
    ...new Set(
      drafts
        .map((draft) => draft.organizationId)
        .filter((id): id is string => typeof id === "string" && id.length > 0)
    ),
  ];
  const profiles = new Map<string, string>();
  const emails = new Map<string, { email: string | null; emailConfirmed: boolean }>();
  const organizations = new Map<string, string>();

  const [profilesResult, emailsResult, organizationsResult] = await Promise.all([
    userIds.length > 0
      ? admin.from("profiles").select("id, display_name").in("id", userIds)
      : Promise.resolve({ data: [], error: null }),
    userIds.length > 0
      ? admin.rpc("lookup_auth_user_emails", { p_user_ids: userIds })
      : Promise.resolve({ data: [], error: null }),
    organizationIds.length > 0
      ? admin.from("organizations").select("id, name").in("id", organizationIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (profilesResult.error) failAudit(profilesResult.error.code);
  if (emailsResult.error) failAudit(emailsResult.error.code);
  if (organizationsResult.error) failAudit(organizationsResult.error.code);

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
  for (const organization of asRows<OrganizationNameRow>(organizationsResult.data)) {
    const name = organization.name.trim();
    if (name.length > 0) organizations.set(organization.id, name);
  }

  return { profiles, emails, organizations };
}

function hydrate(
  draft: DraftEvent,
  identities: {
    profiles: Map<string, string>;
    emails: Map<string, { email: string | null; emailConfirmed: boolean }>;
    organizations: Map<string, string>;
  }
): PlatformAuditEvent {
  if (draft.event.source === "platform_admin") {
    return {
      ...draft.event,
      actor: person(draft.actorUserId, identities),
      target: person(draft.targetUserId, identities),
    };
  }
  return {
    ...draft.event,
    actor: person(draft.actorUserId, identities),
    organizationName: draft.organizationId
      ? identities.organizations.get(draft.organizationId) ?? null
      : null,
  };
}

function person(
  userId: string | null,
  identities: {
    profiles: Map<string, string>;
    emails: Map<string, { email: string | null; emailConfirmed: boolean }>;
  }
): PlatformAuditIdentity | null {
  if (!userId) return null;
  const email = identities.emails.get(userId);
  return {
    displayName: identities.profiles.get(userId) ?? null,
    email: email?.email ?? null,
    emailConfirmed: email?.emailConfirmed ?? false,
  };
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
  if (email.length === 0 || email.length > 320 || !email.includes("@")) return null;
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

function oneOf(value: unknown, allowed: Set<string>): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return allowed.has(trimmed) ? trimmed : null;
}

function failAudit(code: string | undefined): never {
  logger.error("Platform audit log failed", {
    code: code && code.length <= 64 ? code : "AUDIT_LOG_FAILED",
  });
  throw new OperationalError(AUDIT_UNAVAILABLE);
}
