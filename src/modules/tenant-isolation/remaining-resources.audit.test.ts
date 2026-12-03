/**
 * Application isolation for follow-ups, appointments, sales profiles,
 * channel accounts, and organization members.
 *
 * The in-memory client applies eq filters. It does not execute PostgreSQL RLS.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NotFoundError, TenantAccessError } from "@/lib/errors";

const ORG_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ORG_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ORG_DENIED = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const USER_A = "11111111-1111-4111-8111-111111111111";
const AGENT_A = "11111111-1111-4111-8111-111111111112";
const USER_B = "22222222-2222-4222-8222-222222222222";
const LEAD_A = "aaaaaaaa-0000-4000-8000-00000000000a";
const LEAD_B = "bbbbbbbb-0000-4000-8000-00000000000b";
const FOLLOW_A = "f0f0f0f0-f0f0-40f0-80f0-f0f0f0f0f0f0";
const FOLLOW_B = "f1f1f1f1-f1f1-41f1-81f1-f1f1f1f1f1f1";
const APPT_A = "a0a0a0a0-a0a0-40a0-80a0-a0a0a0a0a0a0";
const APPT_B = "a1a1a1a1-a1a1-41a1-81a1-a1a1a1a1a1a1";
const ACCOUNT_A = "acacacac-acac-4aca-8aca-acacacacacac";
const ACCOUNT_B = "bcbcbcbc-bcbc-4bcb-8bcb-bcbcbcbcbcbc";

type Row = Record<string, unknown>;
let tables: Record<string, Row[]>;

vi.mock("@/modules/entitlements/enforce", () => ({
  assertOrganizationEntitlement: vi.fn(async (organizationId: string) => {
    if (organizationId === ORG_DENIED) {
      throw new TenantAccessError();
    }
  }),
}));

function seed(): void {
  tables = {
    organization_members: [
      { organization_id: ORG_A, user_id: USER_A, role: "owner" },
      { organization_id: ORG_A, user_id: AGENT_A, role: "agent" },
      { organization_id: ORG_B, user_id: USER_B, role: "owner" },
      { organization_id: ORG_DENIED, user_id: USER_A, role: "owner" },
    ],
    leads: [
      { id: LEAD_A, organization_id: ORG_A },
      { id: LEAD_B, organization_id: ORG_B },
    ],
    lead_follow_ups: [
      {
        id: FOLLOW_A,
        organization_id: ORG_A,
        lead_id: LEAD_A,
        title: "Follow A",
        status: "pending",
        due_at: "2026-12-05T00:00:00.000Z",
      },
      {
        id: FOLLOW_B,
        organization_id: ORG_B,
        lead_id: LEAD_B,
        title: "Follow B",
        status: "pending",
        due_at: "2026-12-05T00:00:00.000Z",
      },
    ],
    appointments: [
      {
        id: APPT_A,
        organization_id: ORG_A,
        lead_id: LEAD_A,
        status: "scheduled",
        starts_at: "2026-12-06T00:00:00.000Z",
        ends_at: null,
      },
      {
        id: APPT_B,
        organization_id: ORG_B,
        lead_id: LEAD_B,
        status: "scheduled",
        starts_at: "2026-12-06T00:00:00.000Z",
        ends_at: null,
      },
    ],
    organization_sales_profiles: [
      { organization_id: ORG_A, offering_summary: "A offering", service_area: null, qualification_criteria: null, constraints: null, typical_next_step: null, target_customers: null },
      { organization_id: ORG_B, offering_summary: "B offering", service_area: null, qualification_criteria: null, constraints: null, typical_next_step: null, target_customers: null },
    ],
    channel_accounts: [
      {
        id: ACCOUNT_A,
        organization_id: ORG_A,
        channel: "test",
        status: "active",
        provider_destination_id: "dest-a",
        created_by_user_id: USER_A,
        created_at: "2026-12-01T00:00:00.000Z",
        updated_at: "2026-12-01T00:00:00.000Z",
      },
      {
        id: ACCOUNT_B,
        organization_id: ORG_B,
        channel: "test",
        status: "active",
        provider_destination_id: "dest-b",
        created_by_user_id: USER_B,
        created_at: "2026-12-01T00:00:00.000Z",
        updated_at: "2026-12-01T00:00:00.000Z",
      },
    ],
    lead_activities: [],
  };
}

function matches(row: Row, filters: Array<[string, unknown]>): boolean {
  return filters.every(([column, value]) => row[column] === value);
}

function memoryClient() {
  return {
    from(table: string) {
      const filters: Array<[string, unknown]> = [];
      let mode: "select" | "update" | "insert" = "select";
      let payload: Row | null = null;
      const found = () => (tables[table] ?? []).filter((row) => matches(row, filters));
      const builder = {
        select() {
          return builder;
        },
        insert(row: Row) {
          mode = "insert";
          payload = { id: crypto.randomUUID(), ...row };
          (tables[table] ??= []).push(payload);
          return builder;
        },
        update(row: Row) {
          mode = "update";
          payload = row;
          return builder;
        },
        eq(column: string, value: unknown) {
          filters.push([column, value]);
          return builder;
        },
        order() {
          return builder;
        },
        is() {
          return builder;
        },
        lt() {
          return builder;
        },
        gte() {
          return builder;
        },
        range() {
          return Promise.resolve({ data: found(), error: null });
        },
        async maybeSingle() {
          const rows = mode === "update" ? applyUpdate() : found();
          return { data: rows[0] ?? null, error: null };
        },
        async single() {
          if (mode === "insert") {
            return { data: payload, error: payload ? null : { message: "insert failed" } };
          }
          const rows = mode === "update" ? applyUpdate() : found();
          if (rows.length !== 1) {
            return { data: null, error: { message: "no row" } };
          }
          return { data: rows[0], error: null };
        },
        then(resolve: (value: { data: Row[] | null; error: null }) => void) {
          resolve({ data: found(), error: null });
        },
      };
      function applyUpdate(): Row[] {
        const rows = found();
        for (const row of rows) {
          Object.assign(row, payload);
        }
        return rows;
      }
      return builder;
    },
  };
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => memoryClient()),
}));

import { updateLeadFollowUp } from "@/modules/follow-ups/actions";
import { getLeadFollowUp, listFollowUps } from "@/modules/follow-ups/queries";
import { updateAppointment } from "@/modules/appointments/actions";
import { getAppointment, listAppointments } from "@/modules/appointments/queries";
import {
  getOrganizationSalesProfile,
  upsertOrganizationSalesProfile,
} from "@/modules/organizations/sales-profile";
import {
  getChannelAccount,
  listChannelAccounts,
  updateChannelAccountStatus,
} from "@/modules/channels/accounts";
import { getOrganizationMembers } from "@/modules/organizations/queries";
import { createLeadFollowUp } from "@/modules/follow-ups/actions";

describe("remaining organization-owned resources", () => {
  beforeEach(() => {
    seed();
  });

  it("lets each organization read only its own follow-ups, appointments, profiles, accounts, and members", async () => {
    expect((await listFollowUps(ORG_A, USER_A)).map((row) => row.id)).toEqual([FOLLOW_A]);
    expect((await listFollowUps(ORG_B, USER_B)).map((row) => row.id)).toEqual([FOLLOW_B]);
    expect((await listAppointments(ORG_A, USER_A)).map((row) => row.id)).toEqual([APPT_A]);
    expect((await listAppointments(ORG_B, USER_B)).map((row) => row.id)).toEqual([APPT_B]);
    expect((await getOrganizationSalesProfile(ORG_A, USER_A)).offering_summary).toBe("A offering");
    expect((await getOrganizationSalesProfile(ORG_B, USER_B)).offering_summary).toBe("B offering");
    expect((await listChannelAccounts(ORG_A, USER_A)).map((row) => row.id)).toEqual([ACCOUNT_A]);
    expect((await listChannelAccounts(ORG_B, USER_B)).map((row) => row.id)).toEqual([ACCOUNT_B]);
    expect((await getOrganizationMembers(ORG_A, USER_A)).map((row) => row.user_id).sort()).toEqual(
      [AGENT_A, USER_A].sort()
    );
    expect((await getOrganizationMembers(ORG_B, USER_B)).map((row) => row.user_id)).toEqual([
      USER_B,
    ]);
  });

  it("rejects a non-member and an entitlement-denied organization", async () => {
    await expect(listFollowUps(ORG_B, USER_A)).rejects.toBeInstanceOf(TenantAccessError);
    await expect(listAppointments(ORG_A, USER_B)).rejects.toBeInstanceOf(TenantAccessError);
    await expect(getOrganizationSalesProfile(ORG_A, USER_B)).rejects.toBeInstanceOf(
      TenantAccessError
    );
    await expect(listChannelAccounts(ORG_B, USER_A)).rejects.toBeInstanceOf(TenantAccessError);
    await expect(getOrganizationMembers(ORG_A, USER_B)).rejects.toBeInstanceOf(TenantAccessError);
    await expect(listFollowUps(ORG_DENIED, USER_A)).rejects.toBeInstanceOf(TenantAccessError);
  });

  it("denies direct ids for follow-ups, appointments, and channel accounts", async () => {
    await expect(getLeadFollowUp(ORG_B, USER_B, FOLLOW_A)).rejects.toBeInstanceOf(NotFoundError);
    await expect(getLeadFollowUp(ORG_A, USER_A, FOLLOW_B)).rejects.toBeInstanceOf(NotFoundError);
    await expect(getAppointment(ORG_B, USER_B, APPT_A)).rejects.toBeInstanceOf(NotFoundError);
    await expect(getAppointment(ORG_A, USER_A, APPT_B)).rejects.toBeInstanceOf(NotFoundError);
    await expect(getChannelAccount(ORG_B, USER_B, ACCOUNT_A)).rejects.toBeInstanceOf(
      NotFoundError
    );
    await expect(getChannelAccount(ORG_A, USER_A, ACCOUNT_B)).rejects.toBeInstanceOf(
      NotFoundError
    );
  });

  it("does not update another organization's follow-up, appointment, or channel account", async () => {
    await expect(
      updateLeadFollowUp(ORG_A, USER_A, FOLLOW_B, { title: "Stolen follow-up" })
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      updateAppointment(ORG_B, USER_B, APPT_A, { location: "Stolen" })
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      updateChannelAccountStatus(ORG_A, USER_A, ACCOUNT_B, { status: "paused" })
    ).rejects.toBeInstanceOf(NotFoundError);

    expect(tables.lead_follow_ups?.find((row) => row.id === FOLLOW_B)?.title).toBe("Follow B");
    expect(tables.appointments?.find((row) => row.id === APPT_A)?.location).toBeUndefined();
    expect(tables.channel_accounts?.find((row) => row.id === ACCOUNT_B)?.status).toBe("active");
  });

  it("rejects an agent for owner/admin channel and sales-profile writes", async () => {
    await expect(
      updateChannelAccountStatus(ORG_A, AGENT_A, ACCOUNT_A, { status: "paused" })
    ).rejects.toBeInstanceOf(TenantAccessError);
    await expect(
      upsertOrganizationSalesProfile(ORG_A, AGENT_A, { offering_summary: "agent edit" })
    ).rejects.toBeInstanceOf(TenantAccessError);
    expect(tables.channel_accounts?.find((row) => row.id === ACCOUNT_A)?.status).toBe("active");
    expect(
      tables.organization_sales_profiles?.find((row) => row.organization_id === ORG_A)
        ?.offering_summary
    ).toBe("A offering");
  });

  it("ignores a client-supplied organization id on follow-up create", async () => {
    const created = await createLeadFollowUp(ORG_A, USER_A, LEAD_A, {
      title: "New follow-up",
      due_at: "2026-12-10T00:00:00.000Z",
      organization_id: ORG_B,
    });

    expect(created.organization_id).toBe(ORG_A);
    expect(
      tables.lead_follow_ups?.find((row) => row.id === created.id)?.organization_id
    ).toBe(ORG_A);
    expect(tables.lead_follow_ups?.some((row) => row.organization_id === ORG_B && row.title === "New follow-up")).toBe(
      false
    );
  });
});
