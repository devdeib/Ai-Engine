import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  redirect: vi.fn(() => {
    throw new Error("NEXT_REDIRECT");
  }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(),
}));

vi.mock("@/lib/logger", () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { setPasswordAction } from "@/modules/auth/set-password";

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    data.set(key, value);
  }
  return data;
}

describe("setPasswordAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("updates the password for the signed-in user and opens the dashboard", async () => {
    const updateUser = vi.fn().mockResolvedValue({ error: null });
    vi.mocked(createClient).mockResolvedValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({ data: { user: { id: "user-1" } } }),
        updateUser,
      },
    } as never);

    await expect(
      setPasswordAction(
        {},
        form({ password: "new-password", confirmPassword: "new-password" })
      )
    ).rejects.toThrow("NEXT_REDIRECT");

    expect(updateUser).toHaveBeenCalledWith({ password: "new-password" });
    expect(redirect).toHaveBeenCalledWith("/dashboard");
  });

  it("returns an error when the password update fails and does not log the password", async () => {
    const updateUser = vi.fn().mockResolvedValue({
      error: { message: "weak password secret-value" },
    });
    vi.mocked(createClient).mockResolvedValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({ data: { user: { id: "user-1" } } }),
        updateUser,
      },
    } as never);

    const result = await setPasswordAction(
      {},
      form({ password: "new-password", confirmPassword: "new-password" })
    );

    expect(result).toEqual({
      error: "Could not update the password. Try again.",
    });
    expect(JSON.stringify(result)).not.toContain("new-password");
    expect(JSON.stringify(result)).not.toContain("secret-value");
    expect(redirect).not.toHaveBeenCalled();
  });

  it("rejects a signed-out visitor before calling updateUser", async () => {
    const updateUser = vi.fn();
    vi.mocked(createClient).mockResolvedValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({ data: { user: null } }),
        updateUser,
      },
    } as never);

    const result = await setPasswordAction(
      {},
      form({ password: "new-password", confirmPassword: "new-password" })
    );

    expect(result.error).toMatch(/expired/i);
    expect(updateUser).not.toHaveBeenCalled();
  });

  it("rejects passwords that do not match", async () => {
    const result = await setPasswordAction(
      {},
      form({ password: "new-password", confirmPassword: "other-password" })
    );
    expect(result.fieldErrors?.confirmPassword?.[0]).toBe(
      "Passwords do not match"
    );
    expect(createClient).not.toHaveBeenCalled();
  });
});
