import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import AdminConsoleError from "@/app/admin/(console)/error";

describe("platform admin console error boundary", () => {
  it("shows a generic message and retries without infrastructure details", async () => {
    const user = userEvent.setup();
    const retry = vi.fn();
    const error = new Error(
      "permission denied for table platform_admins at postgres"
    );
    error.stack = "Error: permission denied\n    at Client.query";

    render(<AdminConsoleError error={error} retry={retry} />);

    expect(
      screen.getByRole("heading", {
        name: "Platform administration is unavailable",
      })
    ).toBeInTheDocument();
    expect(
      screen.getByText("Platform administration is temporarily unavailable.")
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(
      /platform_admins|postgres|permission denied|Client\.query/i
    );

    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("uses the router retry and stays off the service-role client", () => {
    const source = readFileSync(
      resolve(process.cwd(), "src/app/admin/(console)/error.tsx"),
      "utf8"
    );
    expect(source).toContain('"use client"');
    expect(source).toContain("retry()");
    expect(source).not.toContain("error.message");
    expect(source).not.toContain("error.stack");
    expect(source).not.toContain("error.digest");
    expect(source).not.toContain("@/lib/supabase/admin");
    expect(source).not.toContain("@/lib/env.server");
    expect(source).not.toContain("requirePlatformAdmin");
    expect(source).not.toContain("AuthenticationError");
    expect(source).not.toContain("AuthorizationError");
    expect(
      existsSync(resolve(process.cwd(), "src/app/admin/bootstrap/error.tsx"))
    ).toBe(false);
  });
});
