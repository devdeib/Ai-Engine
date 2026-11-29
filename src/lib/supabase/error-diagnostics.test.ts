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

  it.each([
    ["an http URL", "request failed for http://example.com/hook"],
    ["an https URL", "request failed for https://example.com/hook"],
    ["a www URL", "see www.example.com/status"],
    ["a bare domain", "host example.com rejected the key"],
    ["a domain path", "path api.telegram.org/setWebhook failed"],
    ["localhost", "connection refused by localhost:3000"],
    ["an email address", "notify owner@example.com"],
    ["an IPv4 address", "connect 10.0.0.8 refused"],
    ["a dotted phone number", "call 555-010-1234"],
    ["an international phone number", "call +966501234567"],
    ["a long digit sequence", "id 0551234567 was rejected"],
  ])("rejects %s", (_label, message) => {
    expect(supabaseErrorDiagnostics({ code: "42501", message }).safeMessage).toBeNull();
  });

  it("keeps generic PostgREST messages", () => {
    expect(supabaseErrorDiagnostics({ message: "Invalid API key" }).safeMessage).toBe(
      "Invalid API key"
    );
    expect(supabaseErrorDiagnostics({ message: "permission denied" }).safeMessage).toBe(
      "permission denied"
    );
    expect(
      supabaseErrorDiagnostics({
        message: "permission denied for table channel_account_secrets",
      }).safeMessage
    ).toBe("permission denied for table channel_account_secrets");
  });

  it("rejects a URL that begins after the 180 character limit", () => {
    const message = `${"permission denied ".repeat(12)} https://example.com/hook`;
    expect(message.length).toBeGreaterThan(180);
    expect(supabaseErrorDiagnostics({ message }).safeMessage).toBeNull();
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
