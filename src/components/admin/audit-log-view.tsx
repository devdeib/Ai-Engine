import Link from "next/link";
import type {
  PlatformAuditEvent,
  PlatformAuditFilters,
  PlatformAuditLog,
} from "@/modules/platform-admin/audit-log";
import { formatDateTime } from "@/lib/utils";

const ACTION_LABELS: Record<string, string> = {
  bootstrap: "Platform admin bootstrap",
  grant_admin: "Platform admin granted",
  revoke_admin: "Platform admin revoked",
  backfill_active: "Access initialized",
  pilot_admit: "Pilot access granted",
  grant_manual: "Free access granted",
  provision_pending: "Access marked pending",
  revoke_pilot: "Pilot access revoked",
  revoke_grant: "Access revoked",
  suspend: "Organization suspended",
  reactivate: "Organization reactivated",
  set_public_signup_enabled: "Public signup setting changed",
  free_access_backfill: "Free access backfill",
  free_access_normalization: "Free access normalized",
  provision_organization_as_admin: "Organization provisioned",
};

const ACTOR_LABELS: Record<string, string> = {
  platform_admin: "Platform admin",
  system: "System",
  signup: "Signup",
  bootstrap: "Bootstrap",
  unknown: "Unknown",
};

const STATUS_LABELS: Record<string, string> = {
  active: "Active",
  suspended: "Suspended",
  expired: "Expired",
  pending: "Pending",
};

const SOURCE_LABELS: Record<string, string> = {
  manual_grant: "Free access",
  pilot_free: "Pilot",
  trial: "Trial",
  paid: "Paid",
  none: "No access",
};

export function AuditLogView({ log }: { log: PlatformAuditLog }) {
  const pageCount = log.accessiblePageCount;
  const accessibleEvents = log.accessiblePageCount * log.pageSize;
  const olderEventsHidden = log.total > accessibleEvents;

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">Audit Log</h1>
        <p className="max-w-2xl text-sm text-muted-foreground">
          Read-only record of platform administration and company access changes.
        </p>
        <p className="text-sm">
          {log.total} {log.total === 1 ? "event" : "events"} match
        </p>
        {olderEventsHidden ? (
          <p className="max-w-2xl text-sm text-muted-foreground">
            Only the latest {accessibleEvents} matching events can be paged
            here. Narrow the filters to inspect older matching events.
          </p>
        ) : null}
      </div>

      <form method="get" action="/admin/audit" className="grid gap-3 rounded-lg border border-border bg-card p-4 sm:grid-cols-2 lg:grid-cols-5">
        <input type="hidden" name="page" value="1" />
        <FilterSelect
          label="Source"
          name="source"
          value={log.filters.source ?? ""}
          options={[
            ["", "All sources"],
            ["platform_admin", "Platform admin"],
            ["organization_entitlement", "Company access"],
          ]}
        />
        <FilterSelect
          label="Actor"
          name="actorType"
          value={log.filters.actorType ?? ""}
          options={[
            ["", "All actors"],
            ["platform_admin", "Platform admin"],
            ["system", "System"],
            ["signup", "Signup"],
            ["bootstrap", "Bootstrap"],
          ]}
        />
        <FilterSelect
          label="Action"
          name="action"
          value={log.filters.action ?? ""}
          options={[
            ["", "All actions"],
            ...Object.entries(ACTION_LABELS),
          ]}
        />
        <label className="space-y-1 text-xs font-medium text-muted-foreground">
          Organization
          <input
            name="organizationId"
            defaultValue={log.filters.organizationId ?? ""}
            placeholder="Organization id"
            className="block h-9 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground"
          />
        </label>
        <div className="flex items-end">
          <button
            type="submit"
            className="h-9 rounded-md bg-primary px-3 text-sm font-semibold text-primary-foreground"
          >
            Apply
          </button>
        </div>
      </form>

      {log.events.length === 0 ? (
        <div className="rounded-lg border border-border bg-card px-6 py-16 text-center">
          <h2 className="text-lg font-semibold tracking-tight">No audit events</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            {log.total === 0
              ? "Nothing in this view has been recorded."
              : "Return to the first page of the log."}
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-card">
          <table className="w-full min-w-[860px] text-left text-sm">
            <thead className="border-b border-border text-xs tracking-wide text-muted-foreground uppercase">
              <tr>
                <th className="px-4 py-3 font-semibold">Time</th>
                <th className="px-4 py-3 font-semibold">Event</th>
                <th className="px-4 py-3 font-semibold">Actor</th>
                <th className="px-4 py-3 font-semibold">Scope</th>
                <th className="px-4 py-3 font-semibold">Summary</th>
              </tr>
            </thead>
            <tbody>
              {log.events.map((event) => (
                <tr key={`${event.source}-${event.id}`} className="border-b border-border last:border-b-0">
                  <td className="px-4 py-3 align-top text-muted-foreground">
                    {formatDateTime(event.createdAt)}
                  </td>
                  <td className="px-4 py-3 align-top font-medium">{actionLabel(event.action)}</td>
                  <td className="px-4 py-3 align-top">
                    <p>{event.actor?.displayName ?? "Name unavailable"}</p>
                    <p className="text-xs text-muted-foreground">
                      {event.actor?.email ?? "Email unavailable"}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {ACTOR_LABELS[event.actorType] ?? "Unknown"}
                    </p>
                  </td>
                  <td className="px-4 py-3 align-top">
                    {event.source === "platform_admin"
                      ? "Platform"
                      : event.platformLevel
                        ? "Platform"
                        : event.organizationName ?? "Organization unavailable"}
                  </td>
                  <td className="px-4 py-3 align-top text-muted-foreground">
                    {summary(event)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {pageCount > 1 ? (
        <div className="flex items-center justify-between gap-3 text-sm">
          <p className="text-muted-foreground">
            Page {log.page} of {pageCount}
          </p>
          <div className="flex gap-3">
            {log.page > 1 ? (
              <Link href={auditHref(log.page - 1, log.pageSize, log.filters)} className="font-medium text-zeus-blue">
                Previous
              </Link>
            ) : (
              <span className="text-muted-foreground">Previous</span>
            )}
            {log.page < pageCount ? (
              <Link href={auditHref(log.page + 1, log.pageSize, log.filters)} className="font-medium text-zeus-blue">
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

function FilterSelect({
  label,
  name,
  value,
  options,
}: {
  label: string;
  name: string;
  value: string;
  options: [string, string][];
}) {
  return (
    <label className="space-y-1 text-xs font-medium text-muted-foreground">
      {label}
      <select
        name={name}
        defaultValue={value}
        className="block h-9 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground"
      >
        {options.map(([optionValue, optionLabel]) => (
          <option key={optionValue || "all"} value={optionValue}>
            {optionLabel}
          </option>
        ))}
      </select>
    </label>
  );
}

function actionLabel(action: string): string {
  return ACTION_LABELS[action] ?? action.replaceAll("_", " ");
}

function summary(event: PlatformAuditEvent): string {
  if (event.source === "platform_admin") {
    const target = [event.target?.displayName, event.target?.email]
      .filter((part): part is string => Boolean(part))
      .join(", ");
    return target.length > 0 ? `Target ${target}` : "Target unavailable";
  }
  const status = transition(
    labelValue(event.fromStatus, STATUS_LABELS),
    labelValue(event.toStatus, STATUS_LABELS)
  );
  const access = transition(
    labelValue(event.fromAccessSource, SOURCE_LABELS),
    labelValue(event.toAccessSource, SOURCE_LABELS)
  );
  const parts = [
    status ? `Status ${status}` : null,
    access ? `Access ${access}` : null,
    event.reason,
  ].filter((part): part is string => Boolean(part));
  return parts.length > 0 ? parts.join(". ") : "No additional detail";
}

function transition(from: string | null, to: string | null): string | null {
  if (!from && !to) return null;
  return `${from ?? "none"} to ${to ?? "none"}`;
}

function labelValue(value: string | null, labels: Record<string, string>): string | null {
  if (!value) return null;
  return labels[value] ?? value.replaceAll("_", " ");
}

function auditHref(page: number, pageSize: number, filters: PlatformAuditFilters): string {
  const params = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize),
  });
  if (filters.source) params.set("source", filters.source);
  if (filters.actorType) params.set("actorType", filters.actorType);
  if (filters.action) params.set("action", filters.action);
  if (filters.organizationId) params.set("organizationId", filters.organizationId);
  return `/admin/audit?${params.toString()}`;
}
