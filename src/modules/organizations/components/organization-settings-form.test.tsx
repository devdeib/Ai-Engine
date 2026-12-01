import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { OrganizationSettingsForm } from "./organization-settings-form";

const ORG_A = "aaaaaaaa-0000-0000-0000-000000000001";

const emptyProfile = {
  offering_summary: null,
  service_area: null,
  qualification_criteria: null,
  constraints: null,
  typical_next_step: null,
  target_customers: null,
};

const initialOrganization = {
  name: "Jane's Organization",
  industry: null as string | null,
  country: null as string | null,
  city: null as string | null,
  website: null as string | null,
  description: null as string | null,
};

function jsonResponse(data: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
  };
}

describe("OrganizationSettingsForm", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("lets an owner edit company name and profile, including an empty profile", async () => {
    const user = userEvent.setup();
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse({ data: emptyProfile }) as Response
    );

    render(
      <OrganizationSettingsForm
        organizationId={ORG_A}
        role="owner"
        initialOrganization={initialOrganization}
      />
    );

    expect(
      await screen.findByLabelText("Company name")
    ).toHaveValue("Jane's Organization");
    expect(screen.getByLabelText("What we sell")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();

    await user.clear(screen.getByLabelText("Company name"));
    await user.type(screen.getByLabelText("Company name"), "Marina Homes");
    await user.selectOptions(screen.getByLabelText("Industry"), "real_estate");
    await user.type(screen.getByLabelText("Country"), "United Arab Emirates");
    await user.type(screen.getByLabelText("What we sell"), "Waterfront apartments");
    await user.type(
      screen.getByLabelText("Service area / locations"),
      "Dubai Marina"
    );

    vi.mocked(fetch)
      .mockResolvedValueOnce(
        jsonResponse({ data: { name: "Marina Homes" } }) as Response
      )
      .mockResolvedValueOnce(
        jsonResponse({
          data: {
            ...emptyProfile,
            offering_summary: "Waterfront apartments",
            service_area: "Dubai Marina",
          },
        }) as Response
      );

    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent("Company profile saved.");
    });

    const calls = vi.mocked(fetch).mock.calls;
    const nameCall = calls.find(
      ([url, init]) =>
        String(url).endsWith(`/organizations/${ORG_A}`) &&
        (init as RequestInit | undefined)?.method === "PATCH"
    );
    const profileCall = calls.find(
      ([url, init]) =>
        String(url).includes("/sales-profile") &&
        (init as RequestInit | undefined)?.method === "PATCH"
    );
    expect(nameCall).toBeDefined();
    expect(JSON.parse(String((nameCall?.[1] as RequestInit).body))).toEqual({
      name: "Marina Homes",
      industry: "real_estate",
      country: "United Arab Emirates",
      city: null,
      website: null,
      description: null,
    });
    expect(profileCall).toBeDefined();
    expect(JSON.parse(String((profileCall?.[1] as RequestInit).body))).toEqual({
      offering_summary: "Waterfront apartments",
      service_area: "Dubai Marina",
      qualification_criteria: "",
      constraints: "",
      typical_next_step: "",
      target_customers: "",
    });
  });

  it("does not let an agent mutate", async () => {
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse({ data: emptyProfile }) as Response
    );

    render(
      <OrganizationSettingsForm
        organizationId={ORG_A}
        role="agent"
        initialOrganization={{
          ...initialOrganization,
          name: "Acme Realty",
        }}
      />
    );

    expect(await screen.findByLabelText("Company name")).toBeDisabled();
    expect(screen.getByLabelText("What we sell")).toBeDisabled();
    expect(
      screen.getByText("Only owners and admins can change this profile.")
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
  });

  it("displays validation errors from the API", async () => {
    const user = userEvent.setup();
    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse({ data: emptyProfile }) as Response
    );

    render(
      <OrganizationSettingsForm
        organizationId={ORG_A}
        role="admin"
        initialOrganization={{
          ...initialOrganization,
          name: "Acme",
        }}
      />
    );
    await screen.findByLabelText("Company name");

    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      status: 422,
      json: async () => ({
        error: {
          message: "Validation failed",
          details: { name: ["Name is too long"] },
        },
      }),
    } as Response);

    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Name is too long")).toBeInTheDocument();
    expect(
      await screen.findByText("Validation failed")
    ).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("reports when company details could not be saved", async () => {
    const user = userEvent.setup();
    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse({ data: emptyProfile }) as Response
    );

    render(
      <OrganizationSettingsForm
        organizationId={ORG_A}
        role="owner"
        initialOrganization={initialOrganization}
      />
    );
    await screen.findByLabelText("Company name");

    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: async () => ({
        error: { message: "Organization update failed" },
      }),
    } as Response);

    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText("Organization update failed")
    ).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    const patchCalls = vi.mocked(fetch).mock.calls.filter(
      ([, init]) => (init as RequestInit | undefined)?.method === "PATCH"
    );
    expect(patchCalls).toHaveLength(1);
    expect(String(patchCalls[0]?.[0])).toMatch(
      new RegExp(`/organizations/${ORG_A}$`)
    );
  });

  it("reports partial save when company details succeed but sales profile fails", async () => {
    const user = userEvent.setup();
    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse({ data: emptyProfile }) as Response
    );

    render(
      <OrganizationSettingsForm
        organizationId={ORG_A}
        role="owner"
        initialOrganization={initialOrganization}
      />
    );

    await user.clear(await screen.findByLabelText("Company name"));
    await user.type(screen.getByLabelText("Company name"), "Marina Homes");
    await user.type(
      screen.getByLabelText("What we sell"),
      "Waterfront apartments"
    );
    await user.type(screen.getByLabelText("Target customers"), "Investors");

    vi.mocked(fetch)
      .mockResolvedValueOnce(
        jsonResponse({ data: { name: "Marina Homes" } }) as Response
      )
      .mockResolvedValueOnce({
        ok: false,
        status: 500,
        json: async () => ({
          error: { message: "Sales profile update failed" },
        }),
      } as Response);

    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText(
        "Company details were saved, but sales profile changes were not. You can retry without re-entering company details."
      )
    ).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByLabelText("What we sell")).toHaveValue(
      "Waterfront apartments"
    );
    expect(screen.getByLabelText("Target customers")).toHaveValue("Investors");
    expect(screen.getByLabelText("Company name")).toHaveValue("Marina Homes");
  });

  it("retries after a partial failure without losing entered sales values", async () => {
    const user = userEvent.setup();
    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse({ data: emptyProfile }) as Response
    );

    render(
      <OrganizationSettingsForm
        organizationId={ORG_A}
        role="owner"
        initialOrganization={initialOrganization}
      />
    );

    await user.clear(await screen.findByLabelText("Company name"));
    await user.type(screen.getByLabelText("Company name"), "Marina Homes");
    await user.type(
      screen.getByLabelText("What we sell"),
      "Waterfront apartments"
    );

    vi.mocked(fetch)
      .mockResolvedValueOnce(
        jsonResponse({ data: { name: "Marina Homes" } }) as Response
      )
      .mockResolvedValueOnce({
        ok: false,
        status: 500,
        json: async () => ({
          error: { message: "Sales profile update failed" },
        }),
      } as Response);

    await user.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText(
      "Company details were saved, but sales profile changes were not. You can retry without re-entering company details."
    );

    expect(screen.getByLabelText("What we sell")).toHaveValue(
      "Waterfront apartments"
    );

    vi.mocked(fetch)
      .mockResolvedValueOnce(
        jsonResponse({ data: { name: "Marina Homes" } }) as Response
      )
      .mockResolvedValueOnce(
        jsonResponse({
          data: {
            ...emptyProfile,
            offering_summary: "Waterfront apartments",
          },
        }) as Response
      );

    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(
        "Company profile saved."
      );
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByLabelText("What we sell")).toHaveValue(
      "Waterfront apartments"
    );

    const profilePatches = vi
      .mocked(fetch)
      .mock.calls.filter(
        ([url, init]) =>
          String(url).includes("/sales-profile") &&
          (init as RequestInit | undefined)?.method === "PATCH"
      );
    expect(profilePatches).toHaveLength(2);
    expect(
      JSON.parse(String((profilePatches[1]?.[1] as RequestInit).body))
        .offering_summary
    ).toBe("Waterfront apartments");
  });
});
