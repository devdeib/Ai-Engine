import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const bootstrapFirstPlatformAdmin = vi.fn();

vi.mock("@/modules/platform-admin/bootstrap", () => ({
  bootstrapFirstPlatformAdmin: (...args: unknown[]) =>
    bootstrapFirstPlatformAdmin(...args),
}));

import BootstrapPage from "@/app/admin/bootstrap/page";
import { BootstrapForm } from "@/app/admin/bootstrap/bootstrap-form";

describe("platform admin bootstrap page", () => {
  beforeEach(() => {
    bootstrapFirstPlatformAdmin.mockReset();
  });

  it("does not invoke the bootstrap action while rendering", () => {
    render(<BootstrapPage />);
    expect(bootstrapFirstPlatformAdmin).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Bootstrap platform admin" })
    ).toBeInTheDocument();
    expect(document.querySelector("input")).toBeNull();
  });

  it("submits only through the form action and passes no user id", async () => {
    const user = userEvent.setup();
    bootstrapFirstPlatformAdmin.mockResolvedValue({
      ok: true,
      message: "Platform admin bootstrap completed.",
    });

    render(
      <BootstrapForm
        action={(input) => bootstrapFirstPlatformAdmin(input)}
      />
    );
    expect(bootstrapFirstPlatformAdmin).not.toHaveBeenCalled();

    await user.click(
      screen.getByRole("button", { name: "Bootstrap platform admin" })
    );

    expect(bootstrapFirstPlatformAdmin).toHaveBeenCalledTimes(1);
    const submitted = bootstrapFirstPlatformAdmin.mock.calls[0]?.[0] as FormData;
    expect(submitted).toBeInstanceOf(FormData);
    expect(submitted.get("userId")).toBeNull();
    expect(submitted.get("actorType")).toBeNull();
    expect(
      await screen.findByRole("status")
    ).toHaveTextContent("Platform admin bootstrap completed.");
  });

  it("shows the action failure message without a database error", async () => {
    const user = userEvent.setup();
    bootstrapFirstPlatformAdmin.mockResolvedValue({
      ok: false,
      message: "Platform admin bootstrap is unavailable.",
    });

    render(<BootstrapForm action={(input) => bootstrapFirstPlatformAdmin(input)} />);
    await user.click(
      screen.getByRole("button", { name: "Bootstrap platform admin" })
    );

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Platform admin bootstrap is unavailable."
    );
    expect(screen.getByRole("status").textContent).not.toMatch(
      /postgres|service_role|stack/i
    );
  });
});
