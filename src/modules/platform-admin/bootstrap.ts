"use server";

/**
 * One-time platform-admin bootstrap.
 *
 * The target user is always the authenticated session user. Arguments from
 * the client are ignored. The database write happens only inside
 * bootstrap_first_platform_admin.
 */
import "server-only";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Database } from "@/lib/db/types";
import { readPlatformAdminBootstrapEmail } from "@/lib/env.server";
import { logger } from "@/lib/logger";
import { isEmailConfirmed } from "@/modules/auth/email-confirmation";
import { bootstrapEmailsMatch } from "@/modules/platform-admin/bootstrap-email";

type BootstrapArgs =
  Database["public"]["Functions"]["bootstrap_first_platform_admin"]["Args"];

export type BootstrapPlatformAdminCode =
  | "UNAUTHENTICATED"
  | "EMAIL_UNCONFIRMED"
  | "BOOTSTRAP_UNAVAILABLE"
  | "ALREADY_COMPLETE"
  | "BOOTSTRAPPED"
  | "FAILED";

export interface BootstrapPlatformAdminResult {
  ok: boolean;
  code: BootstrapPlatformAdminCode;
  message: string;
}

const UNAVAILABLE_MESSAGE = "Platform admin bootstrap is unavailable.";
const FAILED_MESSAGE = "Platform admin bootstrap could not be completed.";

function unavailable(): BootstrapPlatformAdminResult {
  return {
    ok: false,
    code: "BOOTSTRAP_UNAVAILABLE",
    message: UNAVAILABLE_MESSAGE,
  };
}

function failed(): BootstrapPlatformAdminResult {
  return {
    ok: false,
    code: "FAILED",
    message: FAILED_MESSAGE,
  };
}

interface RpcSuccess {
  ok: true;
  idempotent: boolean;
  userId: string;
}

interface RpcFailure {
  ok: false;
  code: string;
}

function parseRpcData(data: unknown): RpcSuccess | RpcFailure | null {
  if (!data || typeof data !== "object") {
    return null;
  }

  const record = data as Record<string, unknown>;
  if (record.ok === true && typeof record.user_id === "string") {
    return {
      ok: true,
      idempotent: record.idempotent === true,
      userId: record.user_id,
    };
  }

  if (
    record.ok === false &&
    record.error &&
    typeof record.error === "object" &&
    typeof (record.error as { code?: unknown }).code === "string"
  ) {
    return {
      ok: false,
      code: (record.error as { code: string }).code,
    };
  }

  return null;
}

export async function bootstrapFirstPlatformAdmin(
  _input?: unknown
): Promise<BootstrapPlatformAdminResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return {
      ok: false,
      code: "UNAUTHENTICATED",
      message: "Authentication required",
    };
  }

  if (!isEmailConfirmed(user)) {
    return {
      ok: false,
      code: "EMAIL_UNCONFIRMED",
      message: "Confirm your email before continuing.",
    };
  }

  const allowlistedEmail = readPlatformAdminBootstrapEmail();
  if (!allowlistedEmail || !user.email) {
    return unavailable();
  }

  if (!bootstrapEmailsMatch(user.email, allowlistedEmail)) {
    return unavailable();
  }

  const admin = createAdminClient();
  // Hand-written Database tables omit Relationship metadata, so the current
  // PostgREST client cannot infer this RPC. The args object is still checked
  // against bootstrap_first_platform_admin.
  const args: BootstrapArgs = { p_user_id: user.id };
  const { data, error } = await admin.rpc(
    "bootstrap_first_platform_admin" as never,
    args as never
  );

  if (error) {
    logger.error("Platform admin bootstrap RPC failed", {
      userId: user.id,
      code: error.code ?? "RPC_FAILED",
    });
    return failed();
  }

  const parsed = parseRpcData(data);
  if (!parsed || (parsed.ok && parsed.userId !== user.id)) {
    logger.error("Platform admin bootstrap RPC returned an unexpected payload", {
      userId: user.id,
    });
    return failed();
  }

  if (!parsed.ok) {
    if (parsed.code === "ALREADY_BOOTSTRAPPED") {
      return unavailable();
    }
    logger.error("Platform admin bootstrap RPC rejected the session user", {
      userId: user.id,
      code: parsed.code,
    });
    return failed();
  }

  if (parsed.idempotent) {
    return {
      ok: true,
      code: "ALREADY_COMPLETE",
      message: "Platform admin bootstrap is already complete.",
    };
  }

  return {
    ok: true,
    code: "BOOTSTRAPPED",
    message: "Platform admin bootstrap completed.",
  };
}
