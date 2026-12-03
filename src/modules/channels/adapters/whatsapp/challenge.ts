/**
 * WhatsApp GET hub challenge. No CRM persistence, no AI, no messages.
 *
 * The verify token is checked before organization access. A denied organization
 * receives the same generic authentication error as a bad token and the
 * challenge is not echoed, so webhook subscription does not complete. This
 * handshake is not the message-delivery retry loop. Message webhooks are
 * acknowledged without persistence in channel ingest.
 */
import "server-only";
import { unstable_rethrow } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";
import { runWithSupabaseClientOverride } from "@/lib/supabase/client-override";
import { createClient } from "@/lib/supabase/server";
import { AuthenticationError, TenantAccessError } from "@/lib/errors";
import { assertOrganizationEntitlement } from "@/modules/entitlements/enforce";
import { signaturesMatch } from "@/modules/channels/hmac";
import { WHATSAPP_HUB_MODE_SUBSCRIBE } from "@/modules/channels/adapters/whatsapp/constants";
import { loadChannelAccountSecrets } from "@/modules/channels/secrets";
import type { ChannelAccount } from "@/lib/db/types";

function genericAuth(): AuthenticationError {
  return new AuthenticationError();
}

function verifyTokensMatch(expected: string, provided: string): boolean {
  return signaturesMatch(expected, provided);
}

export async function handleWhatsAppWebhookChallenge(input: {
  channelAccountId: string;
  searchParams: URLSearchParams;
}): Promise<string> {
  const admin = createAdminClient();
  return runWithSupabaseClientOverride(admin, async () => {
    const mode = input.searchParams.get("hub.mode")?.trim() ?? "";
    const providedToken = input.searchParams.get("hub.verify_token") ?? "";
    const challenge = input.searchParams.get("hub.challenge");
    if (
      mode !== WHATSAPP_HUB_MODE_SUBSCRIBE ||
      !providedToken ||
      challenge === null
    ) {
      throw genericAuth();
    }

    const supabase = await createClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const accountResult = await (supabase.from("channel_accounts") as any)
      .select("id, organization_id, channel, status")
      .eq("id", input.channelAccountId)
      .maybeSingle();

    const account = accountResult.data as ChannelAccount | null;
    if (
      accountResult.error ||
      !account ||
      account.channel !== "whatsapp" ||
      account.status !== "active"
    ) {
      throw genericAuth();
    }

    const secrets = await loadChannelAccountSecrets(
      account.organization_id,
      account.id
    );
    if (!secrets?.webhookVerifyToken) {
      throw genericAuth();
    }

    if (!verifyTokensMatch(secrets.webhookVerifyToken, providedToken)) {
      throw genericAuth();
    }

    try {
      await assertOrganizationEntitlement(account.organization_id);
    } catch (error) {
      unstable_rethrow(error);
      if (error instanceof TenantAccessError) {
        throw genericAuth();
      }
      throw error;
    }

    return challenge;
  });
}
