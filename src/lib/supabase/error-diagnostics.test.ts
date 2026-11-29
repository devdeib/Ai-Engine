import { describe, expect, it } from "vitest";
import { supabaseErrorDiagnostics } from "@/lib/supabase/error-diagnostics";

describe("supabaseErrorDiagnostics", () => {
  it("turns a missing code into null", () => {
    const diagnostics = supabaseErrorDiagnostics(
      { message: "Invalid API key", details: "secret-detail", hint: "secret-hint" },
      401
    );

    expect(diagnostics).toEqual({
      code: null,
      codeMissing: true,
      httpStatus: 401,
      safeMessage: "Invalid API key",
    });
    expect(diagnostics).not.toHaveProperty("details");
    expect(diagnostics).not.toHaveProperty("hint");
    expect(JSON.stringify(diagnostics)).not.toContain("secret-detail");
    expect(JSON.stringify(diagnostics)).not.toContain("secret-hint");
  });

  it("turns an empty code into null", () => {
    expect(supabaseErrorDiagnostics({ code: "", message: "network down" }, 0)).toEqual({
      code: null,
      codeMissing: true,
      httpStatus: 0,
      safeMessage: "network down",
    });
    expect(
      supabaseErrorDiagnostics({ code: "   ", message: "network down" }).code
    ).toBeNull();
  });

  it("preserves PostgreSQL and PostgREST codes", () => {
    expect(supabaseErrorDiagnostics({ code: "42501", message: "permission denied" }).code).toBe(
      "42501"
    );
    expect(
      supabaseErrorDiagnostics({ code: "PGRST202", message: "function missing" }).codeMissing
    ).toBe(false);
  });

  it("redacts messages that contain credential patterns", () => {
    const samples = [
      "token 123456:AA" + "x".repeat(30),
      "header Bearer super-secret-value",
      "jwt eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.sig",
      "prefix whsec_" + "a".repeat(20),
      "url https://api.telegram.org/bot123456:AA" + "x".repeat(20) + "/setWebhook",
      "secret " + "ab".repeat(32),
      "key sb_secret_examplevalue",
      "openai sk-" + "a".repeat(20),
    ];

    for (const message of samples) {
      expect(supabaseErrorDiagnostics({ code: "42501", message }).safeMessage).toBeNull();
    }
  });

  it("truncates a safe message to 180 characters", () => {
    const message = "permission denied ".repeat(20);
    const diagnostics = supabaseErrorDiagnostics({ code: "42501", message });

    expect(diagnostics.safeMessage).toHaveLength(180);
    expect(diagnostics.safeMessage).toBe(message.trim().slice(0, 180));
  });

  it("omits a status that is not a finite number", () => {
    expect(supabaseErrorDiagnostics({ message: "Invalid API key" }, "401").httpStatus).toBeNull();
    expect(supabaseErrorDiagnostics({ message: "Invalid API key" }).httpStatus).toBeNull();
  });
});
