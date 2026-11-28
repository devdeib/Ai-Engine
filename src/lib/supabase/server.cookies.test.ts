import { beforeEach, describe, expect, it, vi } from "vitest";

const setCookie = vi.fn();

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    getAll: () => [],
    set: setCookie,
  })),
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: vi.fn(
    (
      _url: string,
      _key: string,
      options: {
        cookies: {
          setAll: (
            cookies: {
            name: string;
            value: string;
            options?: { httpOnly?: boolean; path?: string };
          }[]
          ) => void;
        };
      }
    ) => {
      options.cookies.setAll([
        {
          name: "sb-access-token",
          value: "session-value",
          options: { httpOnly: true, path: "/" },
        },
      ]);
      return { auth: {} };
    }
  ),
}));

import { createClient } from "@/lib/supabase/server";

describe("SSR session cookies", () => {
  beforeEach(() => {
    setCookie.mockClear();
  });

  it("writes the Supabase session through httpOnly cookies", async () => {
    await createClient();
    expect(setCookie).toHaveBeenCalledWith(
      "sb-access-token",
      "session-value",
      expect.objectContaining({ httpOnly: true })
    );
  });
});
