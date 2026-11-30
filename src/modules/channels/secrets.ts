/**
 * Narrow credential loader for channel_account_secrets.
 * Selects only secret columns, scoped to account id + organization id.
 * Does not query CRM tables. Callers must never log returned values.
 */
import "server-only";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";

export interface ChannelAccountSecretMaterial {
  webhookSecret: string;
  providerAccessToken: string | null;
  webhookVerifyToken: string | null;
}

export interface WhatsAppDeliveryCredentials {
  accessToken: string;
  phoneNumberId: string;
}

export interface EmailDeliveryCredentials {
  accessToken: string;
  mailbox: string;
}

export interface SmsDeliveryCredentials {
  accessToken: string;
  destination: string;
}

export interface TelegramDeliveryCredentials {
  accessToken: string;
}

export type TelegramDeliveryCredentialLoad =
  | { ok: true; accessToken: string }
  | {
      ok: false;
      errorCode:
        | "CREDENTIALS_QUERY_FAILED"
        | "CREDENTIALS_UNAVAILABLE"
        | "PROVIDER_TOKEN_MISSING";
      retryable: boolean;
    };

export async function loadChannelAccountSecrets(
  organizationId: string,
  channelAccountId: string
): Promise<ChannelAccountSecretMaterial | null> {
  const supabase = await createClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase.from("channel_account_secrets") as any)
    .select("webhook_secret, provider_access_token, webhook_verify_token")
    .eq("channel_account_id", channelAccountId)
    .eq("organization_id", organizationId)
    .maybeSingle();

  const webhookSecret =
    typeof data?.webhook_secret === "string" ? data.webhook_secret : "";
  if (error || !webhookSecret) {
    return null;
  }

  return {
    webhookSecret,
    providerAccessToken:
      typeof data.provider_access_token === "string"
        ? data.provider_access_token
        : null,
    webhookVerifyToken:
      typeof data.webhook_verify_token === "string"
        ? data.webhook_verify_token
        : null,
  };
}

export async function loadWhatsAppDeliveryCredentials(
  organizationId: string,
  channelAccountId: string
): Promise<WhatsAppDeliveryCredentials | null> {
  const supabase = await createClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const accountResult = await (supabase.from("channel_accounts") as any)
    .select("id, organization_id, channel, status, provider_destination_id")
    .eq("id", channelAccountId)
    .eq("organization_id", organizationId)
    .maybeSingle();

  const account = accountResult.data as {
    channel?: string;
    status?: string;
    provider_destination_id?: string;
  } | null;

  if (
    accountResult.error ||
    !account ||
    account.channel !== "whatsapp" ||
    account.status !== "active" ||
    !account.provider_destination_id
  ) {
    return null;
  }

  const secrets = await loadChannelAccountSecrets(organizationId, channelAccountId);
  if (!secrets?.providerAccessToken) {
    return null;
  }

  return {
    accessToken: secrets.providerAccessToken,
    phoneNumberId: account.provider_destination_id,
  };
}

export async function loadEmailDeliveryCredentials(
  organizationId: string,
  channelAccountId: string
): Promise<EmailDeliveryCredentials | null> {
  const supabase = await createClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const accountResult = await (supabase.from("channel_accounts") as any)
    .select("id, organization_id, channel, status, provider_destination_id")
    .eq("id", channelAccountId)
    .eq("organization_id", organizationId)
    .maybeSingle();

  const account = accountResult.data as {
    channel?: string;
    status?: string;
    provider_destination_id?: string;
  } | null;

  if (
    accountResult.error ||
    !account ||
    account.channel !== "email" ||
    account.status !== "active" ||
    !account.provider_destination_id
  ) {
    return null;
  }

  const secrets = await loadChannelAccountSecrets(organizationId, channelAccountId);
  if (!secrets?.providerAccessToken) {
    return null;
  }

  return {
    accessToken: secrets.providerAccessToken,
    mailbox: account.provider_destination_id,
  };
}

export async function loadSmsDeliveryCredentials(
  organizationId: string,
  channelAccountId: string
): Promise<SmsDeliveryCredentials | null> {
  const supabase = await createClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const accountResult = await (supabase.from("channel_accounts") as any)
    .select("id, organization_id, channel, status, provider_destination_id")
    .eq("id", channelAccountId)
    .eq("organization_id", organizationId)
    .maybeSingle();

  const account = accountResult.data as {
    channel?: string;
    status?: string;
    provider_destination_id?: string;
  } | null;

  if (
    accountResult.error ||
    !account ||
    account.channel !== "sms" ||
    account.status !== "active" ||
    !account.provider_destination_id
  ) {
    return null;
  }

  const secrets = await loadChannelAccountSecrets(organizationId, channelAccountId);
  if (!secrets?.providerAccessToken) {
    return null;
  }

  return {
    accessToken: secrets.providerAccessToken,
    destination: account.provider_destination_id,
  };
}

export interface VerifiedTelegramAccount {
  channel: string;
  status: string;
  providerDestinationId: string | null;
}

function telegramAccountCanSend(account: {
  channel?: string;
  status?: string;
  providerDestinationId?: string | null;
}): boolean {
  return (
    account.channel === "telegram" &&
    account.status === "active" &&
    Boolean(account.providerDestinationId)
  );
}

function logTelegramCredentialLoad(input: {
  organizationId: string;
  accountQueryMs: number;
  secretQueryMs: number;
  skippedAccountReread: boolean;
  queriedSecret: boolean;
}): void {
  logger.info("FORENSIC_TELEGRAM_CREDENTIALS", {
    organizationId: input.organizationId,
    accountQueryMs: input.accountQueryMs,
    secretQueryMs: input.secretQueryMs,
    skippedAccountReread: input.skippedAccountReread,
    queriedSecret: input.queriedSecret,
    totalMs: input.accountQueryMs + input.secretQueryMs,
  });
}

export async function loadTelegramDeliveryCredentials(
  organizationId: string,
  channelAccountId: string,
  options?: { verifiedAccount?: VerifiedTelegramAccount }
): Promise<TelegramDeliveryCredentialLoad> {
  let accountQueryMs = 0;
  const verified = options?.verifiedAccount;

  if (verified && !telegramAccountCanSend(verified)) {
    logTelegramCredentialLoad({
      organizationId,
      accountQueryMs: 0,
      secretQueryMs: 0,
      skippedAccountReread: true,
      queriedSecret: false,
    });
    return {
      ok: false,
      errorCode: "CREDENTIALS_UNAVAILABLE",
      retryable: false,
    };
  }

  const supabase = await createClient();

  if (!verified) {
    const accountStart = Date.now();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const accountResult = await (supabase.from("channel_accounts") as any)
      .select("id, organization_id, channel, status, provider_destination_id")
      .eq("id", channelAccountId)
      .eq("organization_id", organizationId)
      .maybeSingle();
    accountQueryMs = Date.now() - accountStart;

    if (accountResult.error) {
      logger.warn("Telegram delivery credentials query failed", {
        organizationId,
        code: "CREDENTIALS_QUERY_FAILED",
      });
      logTelegramCredentialLoad({
        organizationId,
        accountQueryMs,
        secretQueryMs: 0,
        skippedAccountReread: false,
        queriedSecret: false,
      });
      return {
        ok: false,
        errorCode: "CREDENTIALS_QUERY_FAILED",
        retryable: true,
      };
    }

    const account = accountResult.data as {
      channel?: string;
      status?: string;
      provider_destination_id?: string;
    } | null;

    if (
      !telegramAccountCanSend({
        channel: account?.channel,
        status: account?.status,
        providerDestinationId: account?.provider_destination_id ?? null,
      })
    ) {
      logTelegramCredentialLoad({
        organizationId,
        accountQueryMs,
        secretQueryMs: 0,
        skippedAccountReread: false,
        queriedSecret: false,
      });
      return {
        ok: false,
        errorCode: "CREDENTIALS_UNAVAILABLE",
        retryable: false,
      };
    }
  }

  // Outbound send only needs the Bot API token. webhook_secret is inbound-only
  // and must not gate delivery. The token is read only after the account is
  // known to be an active Telegram account.
  const secretStart = Date.now();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const secretResult = await (supabase.from("channel_account_secrets") as any)
    .select("provider_access_token")
    .eq("channel_account_id", channelAccountId)
    .eq("organization_id", organizationId)
    .maybeSingle();
  const secretQueryMs = Date.now() - secretStart;

  if (secretResult.error) {
    logger.warn("Telegram delivery credentials query failed", {
      organizationId,
      code: "CREDENTIALS_QUERY_FAILED",
    });
    logTelegramCredentialLoad({
      organizationId,
      accountQueryMs,
      secretQueryMs,
      skippedAccountReread: Boolean(verified),
      queriedSecret: true,
    });
    return {
      ok: false,
      errorCode: "CREDENTIALS_QUERY_FAILED",
      retryable: true,
    };
  }

  if (!secretResult.data) {
    logTelegramCredentialLoad({
      organizationId,
      accountQueryMs,
      secretQueryMs,
      skippedAccountReread: Boolean(verified),
      queriedSecret: true,
    });
    return {
      ok: false,
      errorCode: "CREDENTIALS_UNAVAILABLE",
      retryable: false,
    };
  }

  const accessToken =
    typeof secretResult.data.provider_access_token === "string"
      ? secretResult.data.provider_access_token
      : "";
  if (!accessToken) {
    logTelegramCredentialLoad({
      organizationId,
      accountQueryMs,
      secretQueryMs,
      skippedAccountReread: Boolean(verified),
      queriedSecret: true,
    });
    return {
      ok: false,
      errorCode: "PROVIDER_TOKEN_MISSING",
      retryable: false,
    };
  }

  logTelegramCredentialLoad({
    organizationId,
    accountQueryMs,
    secretQueryMs,
    skippedAccountReread: Boolean(verified),
    queriedSecret: true,
  });
  return { ok: true, accessToken };
}
