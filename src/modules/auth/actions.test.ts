import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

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

vi.mock("@/lib/env", () => ({
  env: {
    NEXT_PUBLIC_APP_URL: "https://ai-engine-ecru.vercel.app",
    NEXT_PUBLIC_SUPABASE_URL: "https://test.supabase.co",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-anon-key",
  },
}));

vi.mock("@/modules/auth/pending-confirmation-cookie", () => ({
  setPendingConfirmationEmailCookie: vi.fn(),
  readPendingConfirmationEmail: vi.fn(),
  clearPendingConfirmationEmailCookie: vi.fn(),
}));

vi.mock("@/modules/auth/resend-rate-limit", () => ({
  RESEND_COOLDOWN_SECONDS: 60,
  RESEND_MAX_ATTEMPTS_15M: 3,
  RESEND_MAX_ATTEMPTS_60M: 5,
  claimSignupResendAttempt: vi.fn(),
  releaseSignupResendAttempt: vi.fn(),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: vi.fn(),
}));

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { redirect } from "next/navigation";
import { logger } from "@/lib/logger";
import {
  resendSignupConfirmationAction,
  signInAction,
  signUpAction,
} from "@/modules/auth/actions";
import {
  GENERIC_RESEND_ERROR_MESSAGE,
  GENERIC_RESEND_RATE_LIMIT_MESSAGE,
  GENERIC_RESEND_SUCCESS_MESSAGE,
  MISSING_PENDING_CONFIRMATION_EMAIL_MESSAGE,
} from "@/modules/auth/resend-confirmation";
import {
  readPendingConfirmationEmail,
  setPendingConfirmationEmailCookie,
} from "@/modules/auth/pending-confirmation-cookie";
import {
  RESEND_COOLDOWN_SECONDS,
  claimSignupResendAttempt,
  releaseSignupResendAttempt,
} from "@/modules/auth/resend-rate-limit";

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    data.set(key, value);
  }
  return data;
}

const validSignup = {
  email: "pilot@example.com",
  password: "long-enough-password",
  fullName: "Pilot User",
  companyName: "Pilot Realty",
  country: "United Arab Emirates",
  city: "Dubai",
  website: "https://pilot.example",
  businessDescription: "Residential brokerage",
};

function mockPublicSignupDbEnabled(enabled: boolean) {
  const maybeSingle = vi.fn().mockResolvedValue({
    data: { public_signup_enabled: enabled },
    error: null,
  });
  vi.mocked(createAdminClient).mockReturnValue({
    from: vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({ maybeSingle }),
      }),
    }),
  } as never);
}

describe("signUpAction", () => {
  const original = process.env.ALLOW_PUBLIC_SIGNUP;

  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.ALLOW_PUBLIC_SIGNUP;
  });

  afterEach(() => {
    if (original === undefined) {
      delete process.env.ALLOW_PUBLIC_SIGNUP;
    } else {
      process.env.ALLOW_PUBLIC_SIGNUP = original;
    }
  });

  it("rejects public sign-up when ALLOW_PUBLIC_SIGNUP is disabled without calling Auth", async () => {
    mockPublicSignupDbEnabled(true);
    const result = await signUpAction({}, form(validSignup));
    expect(result).toEqual({
      error: "Public sign-up is disabled. Ask an operator for access.",
    });
    expect(createClient).not.toHaveBeenCalled();
    expect(createAdminClient).not.toHaveBeenCalled();
  });

  it("rejects public sign-up when the database switch is disabled without calling Auth", async () => {
    process.env.ALLOW_PUBLIC_SIGNUP = "true";
    mockPublicSignupDbEnabled(false);
    const result = await signUpAction({}, form(validSignup));
    expect(result).toEqual({
      error: "Public sign-up is disabled. Ask an operator for access.",
    });
    expect(createClient).not.toHaveBeenCalled();
    expect(createAdminClient).toHaveBeenCalled();
  });

  it("returns field errors when company name is missing", async () => {
    process.env.ALLOW_PUBLIC_SIGNUP = "true";
    mockPublicSignupDbEnabled(true);
    const result = await signUpAction(
      {},
      form({ ...validSignup, companyName: "A" })
    );
    expect(result.fieldErrors?.companyName).toBeDefined();
    expect(createClient).not.toHaveBeenCalled();
  });

  it("succeeds when both registration gates are enabled", async () => {
    process.env.ALLOW_PUBLIC_SIGNUP = "true";
    mockPublicSignupDbEnabled(true);
    const signUp = vi.fn().mockResolvedValue({
      data: {
        user: { id: "user-1", identities: [{ id: "id-1" }] },
        session: { access_token: "session-token" },
      },
      error: null,
    });
    vi.mocked(createClient).mockResolvedValue({
      auth: { signUp },
    } as never);

    await expect(signUpAction({}, form(validSignup))).rejects.toThrow(
      "NEXT_REDIRECT"
    );
    expect(setPendingConfirmationEmailCookie).not.toHaveBeenCalled();
    expect(redirect).toHaveBeenCalledWith("/dashboard");
    expect(signUp).toHaveBeenCalledOnce();
  });

  it("binds the signup email before redirecting to check-email", async () => {
    process.env.ALLOW_PUBLIC_SIGNUP = "true";
    mockPublicSignupDbEnabled(true);
    const signUp = vi.fn().mockResolvedValue({
      data: {
        user: { id: "user-1", identities: [{ id: "id-1" }] },
        session: null,
      },
      error: null,
    });
    vi.mocked(createClient).mockResolvedValue({
      auth: { signUp },
    } as never);

    await expect(signUpAction({}, form(validSignup))).rejects.toThrow(
      "NEXT_REDIRECT"
    );
    expect(setPendingConfirmationEmailCookie).toHaveBeenCalledWith(
      validSignup.email
    );
    expect(redirect).toHaveBeenCalledWith("/auth/check-email");
  });

  it("forces real_estate industry and ignores client industry / sales-profile fields", async () => {
    process.env.ALLOW_PUBLIC_SIGNUP = "true";
    mockPublicSignupDbEnabled(true);
    const signUp = vi.fn().mockResolvedValue({
      data: {
        user: { id: "user-1", identities: [{ id: "id-1" }] },
        session: { access_token: "session-token" },
      },
      error: null,
    });
    vi.mocked(createClient).mockResolvedValue({
      auth: { signUp },
    } as never);

    await expect(
      signUpAction(
        {},
        form({
          ...validSignup,
          industry: "finance",
          offeringSummary: "Should not be sent",
          targetCustomers: "Should not be sent",
        })
      )
    ).rejects.toThrow("NEXT_REDIRECT");

    expect(signUp).toHaveBeenCalledWith({
      email: validSignup.email,
      password: validSignup.password,
      options: {
        emailRedirectTo: "https://ai-engine-ecru.vercel.app/auth/confirm",
        data: {
          full_name: validSignup.fullName,
          company_name: validSignup.companyName,
          industry: "real_estate",
          country: validSignup.country,
          city: validSignup.city,
          website: validSignup.website,
          business_description: validSignup.businessDescription,
        },
      },
    });
  });

  it("succeeds without optional city, website, or business description", async () => {
    process.env.ALLOW_PUBLIC_SIGNUP = "true";
    mockPublicSignupDbEnabled(true);
    const signUp = vi.fn().mockResolvedValue({
      data: {
        user: { id: "user-1", identities: [{ id: "id-1" }] },
        session: null,
      },
      error: null,
    });
    vi.mocked(createClient).mockResolvedValue({
      auth: { signUp },
    } as never);

    await expect(
      signUpAction(
        {},
        form({
          email: validSignup.email,
          password: validSignup.password,
          fullName: validSignup.fullName,
          companyName: validSignup.companyName,
          country: validSignup.country,
        })
      )
    ).rejects.toThrow("NEXT_REDIRECT");

    expect(setPendingConfirmationEmailCookie).toHaveBeenCalledWith(
      validSignup.email
    );
    expect(redirect).toHaveBeenCalledWith("/auth/check-email");
  });

  it("does not reveal an already-registered email address", async () => {
    process.env.ALLOW_PUBLIC_SIGNUP = "true";
    mockPublicSignupDbEnabled(true);
    const signUp = vi.fn().mockResolvedValue({
      data: { user: null, session: null },
      error: { message: "User already registered" },
    });
    vi.mocked(createClient).mockResolvedValue({
      auth: { signUp },
    } as never);

    await expect(signUpAction({}, form(validSignup))).rejects.toThrow(
      "NEXT_REDIRECT"
    );
    expect(setPendingConfirmationEmailCookie).toHaveBeenCalledWith(
      validSignup.email
    );
    expect(redirect).toHaveBeenCalledWith("/auth/check-email");
  });
});

describe("signInAction", () => {
  const original = process.env.ALLOW_PUBLIC_SIGNUP;

  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.ALLOW_PUBLIC_SIGNUP;
  });

  afterEach(() => {
    if (original === undefined) {
      delete process.env.ALLOW_PUBLIC_SIGNUP;
    } else {
      process.env.ALLOW_PUBLIC_SIGNUP = original;
    }
  });

  it("signs in with email and password", async () => {
    const signInWithPassword = vi.fn().mockResolvedValue({ error: null });
    vi.mocked(createClient).mockResolvedValue({
      auth: { signInWithPassword },
    } as never);

    await expect(
      signInAction(
        {},
        form({ email: "pilot@example.com", password: "long-enough-password" })
      )
    ).rejects.toThrow("NEXT_REDIRECT");

    expect(signInWithPassword).toHaveBeenCalledWith({
      email: "pilot@example.com",
      password: "long-enough-password",
    });
    expect(redirect).toHaveBeenCalledWith("/dashboard");
  });

  it("does not consult registration gates when signing in", async () => {
    mockPublicSignupDbEnabled(false);
    const signInWithPassword = vi.fn().mockResolvedValue({ error: null });
    vi.mocked(createClient).mockResolvedValue({
      auth: { signInWithPassword },
    } as never);

    await expect(
      signInAction(
        {},
        form({ email: "pilot@example.com", password: "long-enough-password" })
      )
    ).rejects.toThrow("NEXT_REDIRECT");

    expect(createAdminClient).not.toHaveBeenCalled();
    expect(redirect).toHaveBeenCalledWith("/dashboard");
  });

  it("keeps a failed login on the form without a session redirect", async () => {
    const signInWithPassword = vi.fn().mockResolvedValue({
      error: { message: "Invalid login credentials" },
    });
    vi.mocked(createClient).mockResolvedValue({
      auth: { signInWithPassword },
    } as never);

    const result = await signInAction(
      {},
      form({ email: "pilot@example.com", password: "wrong-password" })
    );

    expect(result).toEqual({ error: "Invalid email or password" });
    expect(redirect).not.toHaveBeenCalled();
  });

  it("binds the email and sends an unconfirmed account to check-email", async () => {
    const signInWithPassword = vi.fn().mockResolvedValue({
      error: { message: "Email not confirmed" },
    });
    vi.mocked(createClient).mockResolvedValue({
      auth: { signInWithPassword },
    } as never);

    await expect(
      signInAction(
        {},
        form({ email: "pilot@example.com", password: "long-enough-password" })
      )
    ).rejects.toThrow("NEXT_REDIRECT");
    expect(setPendingConfirmationEmailCookie).toHaveBeenCalledWith(
      "pilot@example.com"
    );
    expect(redirect).toHaveBeenCalledWith("/auth/check-email");
  });
});

const RESERVED_ATTEMPT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

describe("resendSignupConfirmationAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(claimSignupResendAttempt).mockResolvedValue({
      allowed: true,
      reason: "ok",
      retryAfterSeconds: RESEND_COOLDOWN_SECONDS,
      message: "",
      attemptId: RESERVED_ATTEMPT_ID,
    });
  });

  it("resends using the cookie-bound email and ignores client-submitted email", async () => {
    vi.mocked(readPendingConfirmationEmail).mockResolvedValue(
      "original@example.com"
    );
    const resend = vi.fn().mockResolvedValue({ data: {}, error: null });
    vi.mocked(createClient).mockResolvedValue({
      auth: { resend },
      rpc: vi.fn(),
    } as never);

    const result = await resendSignupConfirmationAction(
      {},
      form({ email: "different@example.com" })
    );

    expect(result).toEqual({
      success: GENERIC_RESEND_SUCCESS_MESSAGE,
      retryAfterSeconds: RESEND_COOLDOWN_SECONDS,
    });
    expect(resend).toHaveBeenCalledWith({
      type: "signup",
      email: "original@example.com",
      options: {
        emailRedirectTo: "https://ai-engine-ecru.vercel.app/auth/confirm",
      },
    });
    expect(JSON.stringify(resend.mock.calls)).not.toContain(
      "different@example.com"
    );
    expect(redirect).not.toHaveBeenCalled();
  });

  it("fails safely when the original-email cookie is missing", async () => {
    vi.mocked(readPendingConfirmationEmail).mockResolvedValue(null);
    const result = await resendSignupConfirmationAction(
      {},
      form({ email: "anyone@example.com" })
    );
    expect(result).toEqual({
      error: MISSING_PENDING_CONFIRMATION_EMAIL_MESSAGE,
    });
    expect(createClient).not.toHaveBeenCalled();
    expect(claimSignupResendAttempt).not.toHaveBeenCalled();
  });

  it("rejects a second attempt before the 60-second cooldown", async () => {
    vi.mocked(readPendingConfirmationEmail).mockResolvedValue(
      "original@example.com"
    );
    vi.mocked(claimSignupResendAttempt).mockResolvedValue({
      allowed: false,
      reason: "cooldown",
      retryAfterSeconds: 47,
      message:
        "Please wait 47 seconds before requesting another confirmation email.",
    });
    vi.mocked(createClient).mockResolvedValue({
      auth: { resend: vi.fn() },
    } as never);

    const result = await resendSignupConfirmationAction({}, form({}));
    expect(result.error).toContain("47");
    expect(result.retryAfterSeconds).toBe(47);
    expect(result.error).not.toMatch(/account|registered|exists/i);
  });

  it("rejects the fourth attempt within 15 minutes", async () => {
    vi.mocked(readPendingConfirmationEmail).mockResolvedValue(
      "original@example.com"
    );
    vi.mocked(claimSignupResendAttempt).mockResolvedValue({
      allowed: false,
      reason: "window_15m",
      retryAfterSeconds: 500,
      message:
        "You have reached the limit of 3 confirmation emails in 15 minutes. Please wait 500 seconds and try again.",
    });
    vi.mocked(createClient).mockResolvedValue({
      auth: { resend: vi.fn() },
    } as never);

    const result = await resendSignupConfirmationAction({}, form({}));
    expect(result.retryAfterSeconds).toBe(500);
    expect(result.error).toMatch(/15 minutes/);
    expect(result.error).not.toMatch(/account|registered|exists/i);
  });

  it("rejects the sixth attempt within 60 minutes", async () => {
    vi.mocked(readPendingConfirmationEmail).mockResolvedValue(
      "original@example.com"
    );
    vi.mocked(claimSignupResendAttempt).mockResolvedValue({
      allowed: false,
      reason: "window_60m",
      retryAfterSeconds: 1800,
      message:
        "You have reached the limit of 5 confirmation emails in 60 minutes. Please wait 1800 seconds and try again.",
    });
    vi.mocked(createClient).mockResolvedValue({
      auth: { resend: vi.fn() },
    } as never);

    const result = await resendSignupConfirmationAction({}, form({}));
    expect(result.retryAfterSeconds).toBe(1800);
    expect(result.error).toMatch(/60 minutes/);
  });

  it("claims the rate-limit slot before calling Auth resend", async () => {
    vi.mocked(readPendingConfirmationEmail).mockResolvedValue(
      "original@example.com"
    );
    const order: string[] = [];
    vi.mocked(claimSignupResendAttempt).mockImplementation(async () => {
      order.push("claim");
      return {
        allowed: true,
        reason: "ok",
        retryAfterSeconds: 60,
        message: "",
        attemptId: RESERVED_ATTEMPT_ID,
      };
    });
    const resend = vi.fn().mockImplementation(async () => {
      order.push("resend");
      return { data: {}, error: null };
    });
    vi.mocked(createClient).mockResolvedValue({
      auth: { resend },
    } as never);

    await resendSignupConfirmationAction({}, form({}));
    expect(order).toEqual(["claim", "resend"]);
    expect(releaseSignupResendAttempt).not.toHaveBeenCalled();
  });

  it("keeps the consumed attempt when Auth returns an error response", async () => {
    vi.mocked(readPendingConfirmationEmail).mockResolvedValue(
      "original@example.com"
    );
    const resend = vi.fn().mockResolvedValue({
      data: {},
      error: { message: "User not found" },
    });
    vi.mocked(createClient).mockResolvedValue({
      auth: { resend },
    } as never);

    const result = await resendSignupConfirmationAction({}, form({}));
    expect(result.success).toBe(GENERIC_RESEND_SUCCESS_MESSAGE);
    expect(releaseSignupResendAttempt).not.toHaveBeenCalled();
  });

  it("releases only the reserved attempt id when Auth throws after a claim", async () => {
    vi.mocked(readPendingConfirmationEmail).mockResolvedValue(
      "original@example.com"
    );
    vi.mocked(createClient).mockRejectedValue(
      new Error("upstream timeout email=original@example.com")
    );

    const result = await resendSignupConfirmationAction({}, form({}));
    expect(result).toEqual({ error: GENERIC_RESEND_ERROR_MESSAGE });
    expect(releaseSignupResendAttempt).toHaveBeenCalledWith(
      "original@example.com",
      RESERVED_ATTEMPT_ID
    );
    expect(JSON.stringify(result)).not.toContain("original@example.com");
  });

  it("returns a rate-limit message from Supabase without leaking Auth details", async () => {
    vi.mocked(readPendingConfirmationEmail).mockResolvedValue(
      "original@example.com"
    );
    const resend = vi.fn().mockResolvedValue({
      data: {},
      error: { message: "over_email_send_rate_limit" },
    });
    vi.mocked(createClient).mockResolvedValue({
      auth: { resend },
    } as never);

    const result = await resendSignupConfirmationAction({}, form({}));
    expect(result).toEqual({
      error: GENERIC_RESEND_RATE_LIMIT_MESSAGE,
      retryAfterSeconds: RESEND_COOLDOWN_SECONDS,
    });
    expect(JSON.stringify(result)).not.toContain("over_email_send_rate_limit");
  });

  it("returns a generic success response for unknown Auth errors", async () => {
    vi.mocked(readPendingConfirmationEmail).mockResolvedValue(
      "original@example.com"
    );
    const resend = vi.fn().mockResolvedValue({
      data: {},
      error: { message: "User not found" },
    });
    vi.mocked(createClient).mockResolvedValue({
      auth: { resend },
    } as never);

    const result = await resendSignupConfirmationAction({}, form({}));
    expect(result).toEqual({
      success: GENERIC_RESEND_SUCCESS_MESSAGE,
      retryAfterSeconds: RESEND_COOLDOWN_SECONDS,
    });
    expect(JSON.stringify(result)).not.toContain("User not found");
    expect(JSON.stringify(vi.mocked(logger.warn).mock.calls)).not.toContain(
      "original@example.com"
    );
  });

  it("does not call signUp or updateUser during resend", async () => {
    vi.mocked(readPendingConfirmationEmail).mockResolvedValue(
      "original@example.com"
    );
    const resend = vi.fn().mockResolvedValue({ data: {}, error: null });
    const signUp = vi.fn();
    const updateUser = vi.fn();
    vi.mocked(createClient).mockResolvedValue({
      auth: { resend, signUp, updateUser },
    } as never);

    await resendSignupConfirmationAction({}, form({}));
    expect(resend).toHaveBeenCalledTimes(1);
    expect(signUp).not.toHaveBeenCalled();
    expect(updateUser).not.toHaveBeenCalled();
  });
});
