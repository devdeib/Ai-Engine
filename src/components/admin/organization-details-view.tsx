import Link from "next/link";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type {
  PlatformOrganizationDetails,
  PlatformOrganizationEntitlementEvent,
  PlatformOrganizationMember,
} from "@/modules/platform-admin/organization-details";
import type { PlatformOrganizationEntitlementStatus } from "@/modules/platform-admin/organizations";
import { OrganizationAccessControls } from "@/components/admin/organization-access-controls";
import { OrganizationLifecycleControls } from "@/components/admin/organization-lifecycle-controls";
import { cn, formatDate, formatDateTime } from "@/lib/utils";

const STATUS_LABEL: Record<PlatformOrganizationEntitlementStatus, string> = {
  active: "Active",
  suspended: "Suspended",
  expired: "Expired",
  pending: "Pending",
  unknown: "Not recorded",
};

const STATUS_CLASS: Record<PlatformOrganizationEntitlementStatus, string> = {
  active: "bg-zeus-blue/12 text-zeus-black",
  suspended: "bg-destructive/10 text-destructive",
  expired: "bg-muted text-muted-foreground",
  pending: "bg-secondary text-secondary-foreground",
  unknown: "bg-muted text-muted-foreground",
};

const SOURCE_LABEL: Record<string, string> = {
  manual_grant: "Free access",
  pilot_free: "Pilot",
  trial: "Trial",
  paid: "Paid",
  none: "No access",
};

const ROLE_LABEL: Record<PlatformOrganizationMember["role"], string> = {
  owner: "Owner",
  admin: "Admin",
  agent: "Agent",
};

const ACTOR_LABEL: Record<string, string> = {
  platform_admin: "Platform admin",
  system: "System",
  signup: "Signup",
  bootstrap: "Bootstrap",
  unknown: "Unknown",
};

export function OrganizationDetailsView({
  organizationId,
  details,
}: {
  organizationId: string;
  details: PlatformOrganizationDetails;
}) {
  const status = details.entitlement?.status ?? "unknown";
  const source = details.entitlement?.accessSource ?? null;

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6">
      <div className="space-y-3">
        <Link
          href="/admin/organizations"
          className="text-sm font-medium text-zeus-blue"
        >
          Organizations
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h1 className="text-2xl font-semibold tracking-tight">{details.name}</h1>
            <p className="text-sm text-muted-foreground">
              {[details.industry, formatLocation(details.city, details.country)]
                .filter((part) => part && part !== "Not recorded")
                .join(" · ") || "Company record"}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <span
              className={cn(
                "inline-flex rounded-md px-2 py-1 text-xs font-semibold",
                STATUS_CLASS[status]
              )}
            >
              {STATUS_LABEL[status]}
            </span>
            {details.deleted ? (
              <span className="inline-flex rounded-md bg-destructive/10 px-2 py-1 text-xs font-semibold text-destructive">
                Deleted
              </span>
            ) : null}
          </div>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Company information</CardTitle>
          <CardDescription>Workspace identity recorded for this company.</CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="space-y-3 text-sm">
          <Field label="Company name" value={details.name} />
          <Field label="Workspace slug" value={details.slug} />
          <Field label="Industry" value={details.industry ?? "Not recorded"} />
          <Field label="Country" value={details.country ?? "Not recorded"} />
          <Field label="City" value={details.city ?? "Not recorded"} />
          <WebsiteField website={details.website} />
          <Field label="Description" value={details.description ?? "Not recorded"} />
          <Field label="Created" value={formatDateTime(details.createdAt)} />
          <Field label="Last updated" value={formatDateTime(details.updatedAt)} />
          </dl>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Owners and members</CardTitle>
          <CardDescription>
            {details.memberCount}{" "}
            {details.memberCount === 1 ? "member" : "members"}. Owners, admins,
            and agents are listed separately.
            {details.membersTruncated
              ? ` Showing the earliest ${details.members.length}.`
              : ""}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {details.members.length === 0 ? (
            <p className="text-sm text-muted-foreground">No members are recorded.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead className="border-b border-border text-xs tracking-wide text-muted-foreground uppercase">
                  <tr>
                    <th className="py-2 pr-3 font-semibold">Name</th>
                    <th className="py-2 pr-3 font-semibold">Email</th>
                    <th className="py-2 pr-3 font-semibold">Role</th>
                    <th className="py-2 font-semibold">Joined</th>
                  </tr>
                </thead>
                <tbody>
                  {details.members.map((member, index) => (
                    <tr key={`${member.role}-${member.joinedAt}-${index}`} className="border-b border-border last:border-b-0">
                      <td className="py-3 pr-3 align-top font-medium">
                        {member.displayName ?? "Name unavailable"}
                      </td>
                      <td className="py-3 pr-3 align-top text-muted-foreground">
                        <p>{member.email ?? "Email unavailable"}</p>
                        {member.email && !member.emailConfirmed ? (
                          <p className="text-xs">Unconfirmed</p>
                        ) : null}
                      </td>
                      <td className="py-3 pr-3 align-top">{ROLE_LABEL[member.role]}</td>
                      <td className="py-3 align-top text-muted-foreground">
                        {formatDate(member.joinedAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Account and access</CardTitle>
          <CardDescription>
            Entitlement state for this company.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {details.entitlement ? (
            <dl className="space-y-3 text-sm">
              <Field label="Status" value={STATUS_LABEL[details.entitlement.status]} />
              <Field
                label="Access source"
                value={source ? (SOURCE_LABEL[source] ?? "Not recorded") : "Not recorded"}
              />
              <Field
                label="Expiration"
                value={
                  details.entitlement.expiresAt
                    ? formatDateTime(details.entitlement.expiresAt)
                    : "None"
                }
              />
              <Field
                label="Suspended"
                value={
                  details.entitlement.suspendedAt
                    ? formatDateTime(details.entitlement.suspendedAt)
                    : "Not suspended"
                }
              />
              <Field
                label="Suspension reason"
                value={details.entitlement.suspendedReason ?? "Not recorded"}
              />
              <Field
                label="Reactivated"
                value={
                  details.entitlement.reactivatedAt
                    ? formatDateTime(details.entitlement.reactivatedAt)
                    : "Not recorded"
                }
              />
              <Field
                label="Granted by"
                value={personLabel(details.entitlement.grantedBy)}
              />
              <Field label="Notes" value={details.entitlement.notes ?? "None"} />
            </dl>
          ) : (
            <p className="text-muted-foreground">No entitlement record is stored for this company.</p>
          )}
          {details.deleted ? null : (
            <>
              <OrganizationAccessControls
                organizationId={organizationId}
                status={details.entitlement?.status ?? "unknown"}
                accessSource={details.entitlement?.accessSource ?? null}
              />
              <OrganizationLifecycleControls
                organizationId={organizationId}
                status={details.entitlement?.status ?? "unknown"}
                accessSource={details.entitlement?.accessSource ?? null}
              />
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Access activity</CardTitle>
          <CardDescription>
            {details.entitlementEventCount === 0
              ? "No entitlement events are recorded."
              : `${details.entitlementEventCount} ${
                  details.entitlementEventCount === 1 ? "event" : "events"
                }, newest first.`}
            {details.eventsTruncated
              ? ` Showing the latest ${details.entitlementEvents.length}.`
              : ""}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {details.entitlementEvents.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No access activity has been recorded.
            </p>
          ) : (
            <ol className="space-y-4">
              {details.entitlementEvents.map((event, index) => (
                <li key={`${event.createdAt}-${event.action}-${index}`}>
                  <EventLine event={event} />
                </li>
              ))}
            </ol>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export function OrganizationDetailsUnavailable({
  title,
}: {
  title: string;
}) {
  return (
    <div className="mx-auto w-full max-w-xl space-y-4">
      <Link
        href="/admin/organizations"
        className="text-sm font-medium text-zeus-blue"
      >
        Organizations
      </Link>
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      <p className="text-sm text-muted-foreground">
        This company record is not available.
      </p>
    </div>
  );
}

function EventLine({ event }: { event: PlatformOrganizationEntitlementEvent }) {
  return (
    <div className="border-b border-border pb-4 last:border-b-0">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-medium">{labelAction(event.action)}</p>
        <p className="text-xs text-muted-foreground">{formatDateTime(event.createdAt)}</p>
      </div>
      <p className="mt-1 text-sm text-muted-foreground">
        {ACTOR_LABEL[event.actorType] ?? "Unknown"}
      </p>
      <p className="mt-1 text-sm">
        Status {labelStatus(event.fromStatus)} to {labelStatus(event.toStatus)}
      </p>
      <p className="text-sm">
        Access {labelSource(event.fromAccessSource)} to {labelSource(event.toAccessSource)}
      </p>
      {event.reason ? <p className="mt-1 text-sm">{event.reason}</p> : null}
    </div>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid gap-1 border-t border-border pt-3 first:border-t-0 first:pt-0 sm:grid-cols-[180px_1fr]">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="whitespace-pre-wrap">{value}</dd>
    </div>
  );
}

function WebsiteField({ website }: { website: string | null }) {
  const safe = website && /^https?:\/\//i.test(website) ? website : null;
  return (
    <div className="grid gap-1 border-t border-border pt-3 sm:grid-cols-[180px_1fr]">
      <dt className="text-muted-foreground">Website</dt>
      <dd>
        {safe ? (
          <a href={safe} className="text-zeus-blue" rel="noreferrer">
            {safe}
          </a>
        ) : (
          website ?? "Not recorded"
        )}
      </dd>
    </div>
  );
}

function personLabel(
  person: { displayName: string | null; email: string | null } | null
): string {
  if (!person) return "Not recorded";
  const parts = [person.displayName, person.email].filter(
    (part): part is string => Boolean(part)
  );
  return parts.length > 0 ? parts.join(" · ") : "Name and email unavailable";
}

function formatLocation(city: string | null, country: string | null): string {
  const parts = [city, country].filter(
    (part): part is string => typeof part === "string" && part.length > 0
  );
  return parts.length > 0 ? parts.join(", ") : "Not recorded";
}

function labelAction(action: string): string {
  return action.replaceAll("_", " ");
}

function labelStatus(status: string | null): string {
  if (!status) return "none";
  return STATUS_LABEL[status as PlatformOrganizationEntitlementStatus] ?? "none";
}

function labelSource(source: string | null): string {
  if (!source) return "none";
  return SOURCE_LABEL[source] ?? "none";
}
