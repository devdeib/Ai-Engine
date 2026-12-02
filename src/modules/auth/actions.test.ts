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

import { createClient } from "@/lib/supabase/server";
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
} from "@/modules/auth/resend-confirmation";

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

  it("rejects public sign-up by default without calling Auth", async () => {
    const result = await signUpAction({}, form(validSignup));
    expect(result).toEqual({
      error: "Public sign-up is disabled. Ask an operator for access.",
    });
    expect(createClient).not.toHaveBeenCalled();
  });

  it("returns field errors when company name is missing", async () => {
    process.env.ALLOW_PUBLIC_SIGNUP = "true";
    const result = await signUpAction(
      {},
      form({ ...validSignup, companyName: "A" })
    );
    expect(result.fieldErrors?.companyName).toBeDefined();
    expect(createClient).not.toHaveBeenCalled();
  });

  it("redirects to the dashboard when Auth returns an immediate session", async () => {
    process.env.ALLOW_PUBLIC_SIGNUP = "true";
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
    expect(redirect).toHaveBeenCalledWith("/dashboard");
  });

  it("forces real_estate industry and ignores client industry / sales-profile fields", async () => {
    process.env.ALLOW_PUBLIC_SIGNUP = "true";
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
    const metadata = signUp.mock.calls[0]?.[0]?.options?.data as Record<
      string,
      string
    >;
    expect(metadata).not.toHaveProperty("offering_summary");
    expect(metadata).not.toHaveProperty("target_customers");
  });

  it("succeeds without optional city, website, or business description", async () => {
    process.env.ALLOW_PUBLIC_SIGNUP = "true";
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
        },
      },
    });
    expect(redirect).toHaveBeenCalledWith("/auth/check-email");
  });

  it("redirects to check-email when email confirmation is required", async () => {
    process.env.ALLOW_PUBLIC_SIGNUP = "true";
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
    expect(redirect).toHaveBeenCalledWith("/auth/check-email");
    expect(redirect).not.toHaveBeenCalledWith("/dashboard");
  });

  it("does not reveal an already-registered email address", async () => {
    process.env.ALLOW_PUBLIC_SIGNUP = "true";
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
    expect(redirect).toHaveBeenCalledWith("/auth/check-email");
  });
});

describe("signInAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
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

  it("sends an unconfirmed account to check-email instead of the dashboard", async () => {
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
    expect(redirect).toHaveBeenCalledWith("/auth/check-email");
  });
});

describe("resendSignupConfirmationAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("resends a signup confirmation with the existing confirm redirect URL", async () => {
    const resend = vi.fn().mockResolvedValue({ data: {}, error: null });
    vi.mocked(createClient).mockResolvedValue({
      auth: { resend },
    } as never);

    const result = await resendSignupConfirmationAction(
      {},
      form({ email: "  Pilot@Example.COM " })
    );

    expect(result).toEqual({ success: GENERIC_RESEND_SUCCESS_MESSAGE });
    expect(resend).toHaveBeenCalledWith({
      type: "signup",
      email: "pilot@example.com",
      options: {
        emailRedirectTo: "https://ai-engine-ecru.vercel.app/auth/confirm",
      },
    });
    expect(redirect).not.toHaveBeenCalled();
  });

  it("returns field errors for a missing email", async () => {
    const result = await resendSignupConfirmationAction(
      {},
      form({ email: "" })
    );
    expect(result.fieldErrors?.email).toBeDefined();
    expect(createClient).not.toHaveBeenCalled();
  });

  it("returns field errors for an invalid email", async () => {
    const result = await resendSignupConfirmationAction(
      {},
      form({ email: "not-an-email" })
    );
    expect(result.fieldErrors?.email).toBeDefined();
    expect(createClient).not.toHaveBeenCalled();
  });

  it("returns a rate-limit message without leaking Auth details or account existence", async () => {
    const resend = vi.fn().mockResolvedValue({
      data: {},
      error: { message: "over_email_send_rate_limit" },
    });
    vi.mocked(createClient).mockResolvedValue({
      auth: { resend },
    } as never);

    const result = await resendSignupConfirmationAction(
      {},
      form({ email: "pilot@example.com" })
    );

    expect(result).toEqual({ error: GENERIC_RESEND_RATE_LIMIT_MESSAGE });
    expect(JSON.stringify(result)).not.toContain("over_email_send_rate_limit");
    expect(JSON.stringify(result)).not.toMatch(
      /account|registered|exists|not found|user not found|pilot@example\.com/i
    );
    expect(logger.warn).toHaveBeenCalledWith(
      "Signup confirmation resend rate-limited"
    );
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it("returns the same generic success for unknown Auth errors whether or not the email exists", async () => {
    const messages = [
      "User not found",
      "Email address not found",
      "Email already confirmed",
      "Signup requires a valid password",
    ];

    for (const message of messages) {
      vi.clearAllMocks();
      const resend = vi.fn().mockResolvedValue({
        data: { user: null },
        error: {
          message,
          status: 400,
          code: "unexpected_failure",
        },
      });
      vi.mocked(createClient).mockResolvedValue({
        auth: { resend },
      } as never);

      const result = await resendSignupConfirmationAction(
        {},
        form({ email: "probe@example.com" })
      );

      expect(result).toEqual({ success: GENERIC_RESEND_SUCCESS_MESSAGE });
      expect(JSON.stringify(result)).not.toContain(message);
      expect(JSON.stringify(vi.mocked(logger.warn).mock.calls)).not.toContain(
        "probe@example.com"
      );
      expect(JSON.stringify(vi.mocked(logger.warn).mock.calls)).not.toContain(
        message
      );
      expect(logger.warn).toHaveBeenCalledWith(
        "Signup confirmation resend returned Auth error",
        { reason: "auth_error" }
      );
    }

    expect(redirect).not.toHaveBeenCalledWith("/dashboard");
  });

  it("returns a safe generic error when Supabase client initialization fails", async () => {
    vi.mocked(createClient).mockRejectedValue(
      new Error("Missing SUPABASE_URL for probe@example.com token=abc")
    );

    const result = await resendSignupConfirmationAction(
      {},
      form({ email: "probe@example.com" })
    );

    expect(result).toEqual({ error: GENERIC_RESEND_ERROR_MESSAGE });
    expect(JSON.stringify(result)).not.toContain("probe@example.com");
    expect(JSON.stringify(result)).not.toContain("SUPABASE_URL");
    expect(JSON.stringify(result)).not.toContain("token=abc");
    expect(logger.error).toHaveBeenCalledWith(
      "Signup confirmation resend failed unexpectedly"
    );
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(vi.mocked(logger.error).mock.calls)).not.toContain(
      "probe@example.com"
    );
    expect(redirect).not.toHaveBeenCalled();
  });

  it("returns a safe generic error when auth.resend throws unexpectedly", async () => {
    const resend = vi.fn().mockRejectedValue(
      new Error("upstream timeout otp=12345 email=probe@example.com")
    );
    vi.mocked(createClient).mockResolvedValue({
      auth: { resend },
    } as never);

    const result = await resendSignupConfirmationAction(
      {},
      form({ email: "probe@example.com" })
    );

    expect(result).toEqual({ error: GENERIC_RESEND_ERROR_MESSAGE });
    expect(JSON.stringify(result)).not.toContain("otp=12345");
    expect(JSON.stringify(result)).not.toContain("probe@example.com");
    expect(logger.error).toHaveBeenCalledWith(
      "Signup confirmation resend failed unexpectedly"
    );
    expect(JSON.stringify(vi.mocked(logger.error).mock.calls)).not.toContain(
      "otp=12345"
    );
  });

  it("does not call signUp or updateUser during resend", async () => {
    const resend = vi.fn().mockResolvedValue({ data: {}, error: null });
    const signUp = vi.fn();
    const updateUser = vi.fn();
    vi.mocked(createClient).mockResolvedValue({
      auth: { resend, signUp, updateUser },
    } as never);

    await resendSignupConfirmationAction(
      {},
      form({ email: "pilot@example.com" })
    );

    expect(resend).toHaveBeenCalledTimes(1);
    expect(signUp).not.toHaveBeenCalled();
    expect(updateUser).not.toHaveBeenCalled();
  });

  it("does not log email addresses or Auth payloads on a successful resend", async () => {
    const resend = vi.fn().mockResolvedValue({
      data: { user: { email: "pilot@example.com" } },
      error: null,
    });
    vi.mocked(createClient).mockResolvedValue({
      auth: { resend },
    } as never);

    const result = await resendSignupConfirmationAction(
      {},
      form({ email: "pilot@example.com" })
    );

    expect(result).toEqual({ success: GENERIC_RESEND_SUCCESS_MESSAGE });
    expect(logger.warn).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });
});
