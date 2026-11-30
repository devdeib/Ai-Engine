import type { ChannelAccount } from "@/lib/db/types";
import type { CanonicalInbound } from "@/modules/channels/schema";

export interface ChannelWebhookHeaders {
  get(name: string): string | null;
}

export interface ChannelInboundAdapterInput {
  channelAccountId: string;
  account: ChannelAccount;
  rawBody: string;
  headers: ChannelWebhookHeaders;
}

export type ChannelInboundAdapterResult =
  | { status: "inbound"; event: CanonicalInbound }
  | { status: "ignored" };

export interface ChannelInboundAdapter {
  verifyAndParse(
    input: ChannelInboundAdapterInput
  ): Promise<ChannelInboundAdapterResult>;
}

export interface ChannelDeliveryVerifiedAccount {
  channel: string;
  status: string;
  providerDestinationId: string | null;
}

export interface ChannelDeliverySendInput {
  organizationId: string;
  channelAccountId: string;
  channelIdentityId: string;
  messageId: string;
  destination: string;
  body: string;
  idempotencyKey: string;
  /** Inbound message id when known. Used only to correlate logs and traces. */
  traceId?: string;
  /**
   * Account row already loaded for this send, scoped to organizationId.
   * Telegram uses it to avoid a second account read before loading the bot token.
   */
  verifiedAccount?: ChannelDeliveryVerifiedAccount;
}

export type ChannelDeliverySendResult =
  | { ok: true; providerMessageId: string }
  | { ok: false; errorCode: string; retryable: boolean };

export interface ChannelDeliveryAdapter {
  send(input: ChannelDeliverySendInput): Promise<ChannelDeliverySendResult>;
}
