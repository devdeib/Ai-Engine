import Link from "next/link";
import type { PlatformOrganizationDirectory, PlatformOrganizationEntitlementStatus, PlatformOrganizationListItem, PlatformOrganizationOwnerView } from "@/modules/platform-admin/organizations";
import { cn, formatDate } from "@/lib/utils";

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

export function OrganizationsDirectory({
  directory,
}: {
  directory: PlatformOrganizationDirectory;
}) {
  const { organizations, page, pageSize, total } = directory;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">Organizations</h1>
        <p className="max-w-2xl text-sm text-muted-foreground">
          Central directory of companies using ZEUS. This list is read-only.
        </p>
        <p className="text-sm text-foreground">
          {total} {total === 1 ? "organization" : "organizations"}
        </p>
      </div>

      {organizations.length === 0 ? (
        <div className="rounded-lg border border-border bg-card px-6 py-16 text-center">
          <h2 className="text-lg font-semibold tracking-tight">
            {total === 0 ? "No organizations yet" : "No organizations on this page"}
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            {total === 0
              ? "Companies appear here after someone creates a ZEUS workspace."
              : "Return to the first page of the directory."}
          </p>
          {total > 0 ? (
            <Link
              href={directoryHref(1, pageSize)}
              className="mt-4 inline-flex text-sm font-medium text-zeus-blue"
            >
              First page
            </Link>
          ) : null}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-card">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="border-b border-border text-xs tracking-wide text-muted-foreground uppercase">
              <tr>
                <th className="px-4 py-3 font-semibold">Company</th>
                <th className="px-4 py-3 font-semibold">Industry</th>
                <th className="px-4 py-3 font-semibold">Location</th>
                <th className="px-4 py-3 font-semibold">Owner</th>
                <th className="px-4 py-3 font-semibold">Members</th>
                <th className="px-4 py-3 font-semibold">Access</th>
                <th className="px-4 py-3 font-semibold">Created</th>
              </tr>
            </thead>
            <tbody>
              {organizations.map((organization) => (
                <OrganizationRow key={organization.id} organization={organization} />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {total > pageSize ? (
        <div className="flex items-center justify-between gap-3 text-sm">
          <p className="text-muted-foreground">
            Page {page} of {pageCount}
          </p>
          <div className="flex gap-3">
            {page > 1 ? (
              <Link
                href={directoryHref(page - 1, pageSize)}
                className="font-medium text-zeus-blue"
              >
                Previous
              </Link>
            ) : (
              <span className="text-muted-foreground">Previous</span>
            )}
            {page < pageCount ? (
              <Link
                href={directoryHref(page + 1, pageSize)}
                className="font-medium text-zeus-blue"
              >
                Next
              </Link>
            ) : (
              <span className="text-muted-foreground">Next</span>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function OrganizationRow({
  organization,
}: {
  organization: PlatformOrganizationListItem;
}) {
  return (
    <tr className="border-b border-border last:border-b-0">
      <td className="px-4 py-3 align-top">
        <Link
          href={`/admin/organizations/${organization.id}`}
          className="font-medium text-foreground hover:text-zeus-blue"
        >
          {organization.name}
        </Link>
        {organization.deleted ? (
          <p className="mt-1 text-xs font-medium text-destructive">Deleted</p>
        ) : null}
      </td>
      <td className="px-4 py-3 align-top text-muted-foreground">
        {organization.industry ?? "Not recorded"}
      </td>
      <td className="px-4 py-3 align-top text-muted-foreground">
        {formatLocation(organization.city, organization.country)}
      </td>
      <td className="px-4 py-3 align-top">
        <Owners owners={organization.owners} />
      </td>
      <td className="px-4 py-3 align-top">{organization.memberCount}</td>
      <td className="px-4 py-3 align-top">
        <span
          className={cn(
            "inline-flex rounded-md px-2 py-1 text-xs font-semibold",
            STATUS_CLASS[organization.entitlementStatus]
          )}
        >
          {STATUS_LABEL[organization.entitlementStatus]}
        </span>
        <p className="mt-1 text-xs text-muted-foreground">
          {organization.accessSource
            ? (SOURCE_LABEL[organization.accessSource] ?? "Not recorded")
            : "Not recorded"}
        </p>
      </td>
      <td className="px-4 py-3 align-top text-muted-foreground">
        {formatDate(organization.createdAt)}
      </td>
    </tr>
  );
}

function Owners({ owners }: { owners: PlatformOrganizationOwnerView[] }) {
  if (owners.length === 0) {
    return <p className="text-muted-foreground">No owner</p>;
  }

  const primary = owners.find((owner) => owner.isPrimary) ?? owners[0];
  if (!primary) {
    return <p className="text-muted-foreground">No owner</p>;
  }
  const others = owners.filter((owner) => owner !== primary);

  return (
    <div className="space-y-2">
      <OwnerLine owner={primary} primary />
      {others.length > 0 ? (
        <div className="space-y-2">
          <p className="text-xs font-medium text-muted-foreground">
            {others.length} other {others.length === 1 ? "owner" : "owners"}
          </p>
          {others.map((owner, index) => (
            <OwnerLine key={`${owner.email ?? "owner"}-${index}`} owner={owner} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function OwnerLine({
  owner,
  primary = false,
}: {
  owner: PlatformOrganizationOwnerView;
  primary?: boolean;
}) {
  return (
    <div>
      {primary ? (
        <p className="text-[10px] font-semibold tracking-[0.14em] text-zeus-blue uppercase">
          Primary owner
        </p>
      ) : null}
      <p className="font-medium text-foreground">
        {owner.displayName ?? "Name unavailable"}
      </p>
      <p className="text-xs text-muted-foreground">
        {owner.email ?? "Email unavailable"}
      </p>
      {owner.email && !owner.emailConfirmed ? (
        <p className="text-xs text-muted-foreground">Unconfirmed</p>
      ) : null}
    </div>
  );
}

function formatLocation(city: string | null, country: string | null): string {
  const parts = [city, country].filter(
    (part): part is string => typeof part === "string" && part.length > 0
  );
  return parts.length > 0 ? parts.join(", ") : "Not recorded";
}

function directoryHref(page: number, pageSize: number): string {
  const params = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize),
  });
  return `/admin/organizations?${params.toString()}`;
}
