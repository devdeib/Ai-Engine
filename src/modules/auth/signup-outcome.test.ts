import { describe, expect, it } from "vitest";
import {
  isSignUpAlreadyRegisteredMessage,
  resolveSignUpOutcome,
} from "@/modules/auth/signup-outcome";

describe("resolveSignUpOutcome", () => {
  it("treats an immediate session as authenticated registration", () => {
    expect(
      resolveSignUpOutcome({
        user: { id: "user-1", identities: [{ id: "id-1" }] },
        session: { access_token: "token" },
      })
    ).toEqual({ kind: "authenticated" });
  });

  it("requires confirmation when Auth returns a user without a session", () => {
    expect(
      resolveSignUpOutcome({
        user: { id: "user-1", identities: [{ id: "id-1" }] },
        session: null,
      })
    ).toEqual({ kind: "confirmation_required" });
  });

  it("requires confirmation for Auth anti-enumeration empty responses", () => {
    expect(
      resolveSignUpOutcome({
        user: { id: "user-1", identities: [] },
        session: null,
      })
    ).toEqual({ kind: "confirmation_required" });
  });
});

describe("isSignUpAlreadyRegisteredMessage", () => {
  it("detects already-registered Auth errors", () => {
    expect(
      isSignUpAlreadyRegisteredMessage("User already registered")
    ).toBe(true);
    expect(
      isSignUpAlreadyRegisteredMessage("Email already been registered")
    ).toBe(true);
    expect(isSignUpAlreadyRegisteredMessage("rate limit exceeded")).toBe(
      false
    );
  });
});
