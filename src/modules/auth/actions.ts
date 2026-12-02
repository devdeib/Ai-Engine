"use server";

/**
 * Server Actions for authentication.
 * These run on the server and are called from Client Components via forms.
 */

import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { isPublicSignupEnabled } from "@/modules/auth/public-signup";
import {
  isEmailNotConfirmedAuthError,
} from "@/modules/auth/email-confirmation";
import {
  isSignUpAlreadyRegisteredMessage,
  resolveSignUpOutcome,
} from "@/modules/auth/signup-outcome";
import {
  signUpSchema,
  toAuthSignupMetadata,
} from "@/modules/auth/signup-schema";
import {
  GENERIC_RESEND_ERROR_MESSAGE,
  resendConfirmationSchema,
  resolveResendConfirmationOutcome,
} from "@/modules/auth/resend-confirmation";

const signInSchema = z.object({
  email: z.string().email("Invalid email address"),
  password: z.string().min(6, "Password must be at least 6 characters"),
});

export interface AuthActionResult {
  error?: string;
  success?: string;
  fieldErrors?: Record<string, string[]>;
}

export async function signInAction(
  _prevState: AuthActionResult,
  formData: FormData
): Promise<AuthActionResult> {
  const raw = {
    email: formData.get("email"),
    password: formData.get("password"),
  };

  const parsed = signInSchema.safeParse(raw);
  if (!parsed.success) {
    return { fieldErrors: parsed.error.flatten().fieldErrors };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  });

  if (error) {
    if (isEmailNotConfirmedAuthError(error.message)) {
      redirect("/auth/check-email");
    }
    logger.warn("Sign-in failed", { email: parsed.data.email });
    return { error: "Invalid email or password" };
  }

  redirect("/dashboard");
}

export async function signUpAction(
  _prevState: AuthActionResult,
  formData: FormData
): Promise<AuthActionResult> {
  if (!isPublicSignupEnabled()) {
    return {
      error: "Public sign-up is disabled. Ask an operator for access.",
    };
  }

  // Industry, offering, and target customers are not collected at signup.
  // Industry is forced to real_estate in toAuthSignupMetadata; sales-profile
  // fields are configured later in organization settings.
  const raw = {
    email: formData.get("email"),
    password: formData.get("password"),
    fullName: formData.get("fullName"),
    companyName: formData.get("companyName"),
    country: formData.get("country"),
    city: formData.get("city") ?? "",
    website: formData.get("website") ?? "",
    businessDescription: formData.get("businessDescription") ?? "",
  };

  const parsed = signUpSchema.safeParse(raw);
  if (!parsed.success) {
    return { fieldErrors: parsed.error.flatten().fieldErrors };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      emailRedirectTo: `${env.NEXT_PUBLIC_APP_URL}/auth/confirm`,
      data: toAuthSignupMetadata(parsed.data),
    },
  });

  if (error) {
    // Do not reveal whether the address is already registered.
    if (isSignUpAlreadyRegisteredMessage(error.message)) {
      redirect("/auth/check-email");
    }
    logger.error("Sign-up failed", { error: error.message });
    return { error: "Failed to create account. Please try again." };
  }

  const outcome = resolveSignUpOutcome({
    user: data.user,
    session: data.session,
  });

  if (outcome.kind === "confirmation_required") {
    redirect("/auth/check-email");
  }

  redirect("/dashboard");
}

export async function signOutAction(): Promise<void> {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}

/**
 * Request a fresh signup confirmation email.
 * Does not create accounts, mutate metadata, or reveal whether the address exists.
 */
export async function resendSignupConfirmationAction(
  _prevState: AuthActionResult,
  formData: FormData
): Promise<AuthActionResult> {
  const parsed = resendConfirmationSchema.safeParse({
    email: formData.get("email") ?? "",
  });

  if (!parsed.success) {
    return { fieldErrors: parsed.error.flatten().fieldErrors };
  }

  const emailRedirectTo = `${env.NEXT_PUBLIC_APP_URL}/auth/confirm`;

  try {
    const supabase = await createClient();
    const { error } = await supabase.auth.resend({
      type: "signup",
      email: parsed.data.email,
      options: {
        emailRedirectTo,
      },
    });

    const outcome = resolveResendConfirmationOutcome(error?.message);
    if (outcome.kind === "rate_limited") {
      logger.warn("Signup confirmation resend rate-limited");
      return { error: outcome.message };
    }

    if (error) {
      // Do not log the email or raw Auth payload; keep the response generic.
      logger.warn("Signup confirmation resend returned Auth error", {
        reason: "auth_error",
      });
    }

    return { success: outcome.message };
  } catch {
    logger.error("Signup confirmation resend failed unexpectedly");
    return { error: GENERIC_RESEND_ERROR_MESSAGE };
  }
}
