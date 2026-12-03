/**
 * Channel delivery worker. Delivers already-persisted outbound messages.
 * Never calls the AI execution pipeline or any AI authorization gate.
 */
import "server-only";
import { unstable_rethrow } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { runWithSupabaseClientOverride } from "@/lib/supabase/client-override";
import { OperationalError, TenantAccessError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { recordStage } from "@/lib/latency-trace";
import {
  CHANNEL_DELIVERY_CLAIM_LIMIT,
  CHANNEL_DELIVERY_CRON_CLAIM_LIMIT,
  channelDeliveryIdempotencyKey,
  channelDeliveryRetryDelaySeconds,
  isExternalChannel,
} from "@/modules/channels/constants";
import {
  getDeliveryAdapter,
  UnsupportedChannelError,
} from "@/modules/channels/adapters/registry";
import type { ChannelDeliverySendResult } from "@/modules/channels/adapters/types";
import { claimChannelDeliveryJobs } from "@/modules/channels/delivery/claim";
import { assertOrganizationEntitlement } from "@/modules/entitlements/enforce";
import type { ChannelAccount, ChannelDeliveryJob } from "@/lib/db/types";

export interface ProcessDueChannelDeliveryJobsOptions {
  organizationId?: string;
  limit?: number;
  useAdminClient?: boolean;
}

export async function processDueChannelDeliveryJobs(
  options: ProcessDueChannelDeliveryJobsOptions = {}
): Promise<number> {
  const run = () => drainDueChannelDeliveryJobs(options);
  if (options.useAdminClient) {
    return runWithSupabaseClientOverride(createAdminClient(), run);
  }
  return run();
}

async function drainDueChannelDeliveryJobs(
  options: ProcessDueChannelDeliveryJobsOptions
): Promise<number> {
  const limit =
    options.limit ??
    (options.useAdminClient
      ? CHANNEL_DELIVERY_CRON_CLAIM_LIMIT
      : CHANNEL_DELIVERY_CLAIM_LIMIT);

  const claimStart = Date.now();
  const jobs = await claimChannelDeliveryJobs({
    limit,
    organizationId: options.organizationId ?? null,
  });
  const claimDuration = Date.now() - claimStart;

  if (jobs.length > 0) {
    logger.info("FORENSIC_DELIVERY_CLAIM", {
      organizationId: options.organizationId ?? "all",
      claimMs: claimDuration,
      jobsClaimed: jobs.length,
    });
  }

  for (const job of jobs) {
    await executeClaimedDeliveryJob(job);
  }

  return jobs.length;
}

async function executeClaimedDeliveryJob(
  job: ChannelDeliveryJob
): Promise<void> {
  /* Use the linked inbound message id from the AI job for trace correlation.
     Delivery jobs don't store it directly, so we use the message_id to look up
     the in_reply_to_message_id after scope loading. For now, trace by message_id
     and finalize the trace at the end via any available correlation. */
  try {
    try {
      await assertOrganizationEntitlement(job.organization_id);
    } catch (error) {
      unstable_rethrow(error);
      if (error instanceof TenantAccessError) {
        await persistDeliveryOutcome(job, {
          ok: false,
          errorCode: "TENANT_ACCESS_DENIED",
          retryable: false,
        });
        return;
      }
      if (error instanceof OperationalError) {
        await persistDeliveryOutcome(job, {
          ok: false,
          errorCode: "OPERATIONAL_ERROR",
          retryable: true,
        });
        return;
      }
      throw error;
    }

    const scopeStart = Date.now();
    const scoped = await loadTrustedDeliveryScope(job);
    const scopeDuration = Date.now() - scopeStart;
    if (scoped.traceId) {
      recordStage(
        scoped.traceId,
        scoped.ok ? "delivery_scope_loaded" : "delivery_scope_rejected"
      );
    }
    if (!scoped.ok) {
      logger.info("FORENSIC_DELIVERY_SCOPE", {
        messageId: job.message_id,
        outboundMessageId: job.message_id,
        traceId: scoped.traceId,
        organizationId: job.organization_id,
        ok: false,
        errorCode: scoped.errorCode,
        phase1Parallel: true,
        phase1Ms: scoped.forensics.phase1Ms,
        messageMs: scoped.forensics.messageMs,
        accountMs: scoped.forensics.accountMs,
        refMs: scoped.forensics.refMs,
        identityMs: scoped.forensics.identityMs,
        scopeRefFoldedIntoMessageQuery: scoped.forensics.embedFolded,
        scopeIdentityFoldedIntoMessageQuery: scoped.forensics.embedFolded,
        totalMs: scoped.forensics.phase1Ms,
      });
      await persistDeliveryOutcome(job, {
        ok: false,
        errorCode: scoped.errorCode,
        retryable: false,
      });
      return;
    }

    /* Idempotency fields were loaded with the trusted outbound ref in scope —
       reuse them instead of a second channel_message_refs round trip. */
    const idempotencyStart = Date.now();
    const existingRef = {
      delivery_status: scoped.deliveryStatus,
      provider_message_id: scoped.providerMessageId,
    };
    const idempotencyDuration = Date.now() - idempotencyStart;
    if (
      existingRef.delivery_status === "sent" &&
      existingRef.provider_message_id
    ) {
      await markDeliveryCompleted(job);
      return;
    }

    const adapter = getDeliveryAdapter(scoped.account.channel);
    const idempotencyKey = channelDeliveryIdempotencyKey(job.message_id);
    recordStage(scoped.traceId, "outbound_api_start");
    const apiStart = Date.now();
    const delivered = await adapter.send({
      organizationId: job.organization_id,
      channelAccountId: job.channel_account_id,
      channelIdentityId: scoped.channelIdentityId,
      messageId: job.message_id,
      destination: scoped.destination,
      body: scoped.body,
      idempotencyKey,
      traceId: scoped.traceId,
      verifiedAccount: {
        channel: scoped.account.channel,
        status: scoped.account.status,
        providerDestinationId: scoped.providerDestinationId,
      },
    });
    const apiDuration = Date.now() - apiStart;
    recordStage(scoped.traceId, "outbound_api_done");

    const outcomeStart = Date.now();
    const outcomeParts = await persistDeliveryOutcome(job, delivered);
    const outcomeDuration = Date.now() - outcomeStart;

    logger.info("FORENSIC_DELIVERY_DRAIN", {
      messageId: job.message_id,
      outboundMessageId: job.message_id,
      traceId: scoped.traceId,
      organizationId: job.organization_id,
      channel: scoped.account.channel,
      scopeLoadMs: scopeDuration,
      scopePhase1Ms: scoped.forensics.phase1Ms,
      scopeMessageMs: scoped.forensics.messageMs,
      scopeAccountMs: scoped.forensics.accountMs,
      scopeRefMs: scoped.forensics.refMs,
      scopeIdentityMs: scoped.forensics.identityMs,
      scopeRefFoldedIntoMessageQuery: scoped.forensics.embedFolded,
      scopeIdentityFoldedIntoMessageQuery: scoped.forensics.embedFolded,
      excludesClaimMs: true,
      idempotencyCheckMs: idempotencyDuration,
      idempotencyReusedScopeRef: true,
      providerApiMs: apiDuration,
      outcomePersistMs: outcomeDuration,
      outcomeUpdateRefMs: outcomeParts.updateRefMs,
      outcomeUpdateJobMs: outcomeParts.updateJobMs,
      outcomePath: outcomeParts.path,
      outcomeParallel: false,
      totalMs: scopeDuration + idempotencyDuration + apiDuration + outcomeDuration,
    });
  } catch (error) {
    if (error instanceof UnsupportedChannelError) {
      await persistDeliveryOutcome(job, {
        ok: false,
        errorCode: "CHANNEL_UNSUPPORTED",
        retryable: false,
      });
      return;
    }

    const code = "CHANNEL_DELIVERY_FAILED";
    logger.error("Channel delivery job failed", {
      organizationId: job.organization_id,
      code,
    });
    await persistDeliveryOutcome(job, {
      ok: false,
      errorCode: code,
      retryable: true,
    });
  }
}

async function persistDeliveryOutcome(
  job: ChannelDeliveryJob,
  result: ChannelDeliverySendResult
): Promise<{
  path: "success" | "retry" | "failed";
  updateRefMs: number;
  updateJobMs: number;
}> {
  if (result.ok) {
    const refStart = Date.now();
    await updateMessageRef(job, {
      delivery_status: "sent",
      provider_message_id: result.providerMessageId,
      delivered_at: new Date().toISOString(),
      failed_at: null,
      provider_error_code: null,
    });
    const updateRefMs = Date.now() - refStart;

    const jobStart = Date.now();
    await markDeliveryCompleted(job);
    const updateJobMs = Date.now() - jobStart;

    return { path: "success", updateRefMs, updateJobMs };
  }

  const canRetry =
    result.retryable && job.attempt_count < job.max_attempts;
  if (canRetry) {
    const jobStart = Date.now();
    await markDeliveryRetry(job, result.errorCode);
    const updateJobMs = Date.now() - jobStart;

    const refStart = Date.now();
    await updateMessageRef(job, {
      delivery_status: "queued",
      provider_error_code: result.errorCode,
    });
    const updateRefMs = Date.now() - refStart;

    return { path: "retry", updateRefMs, updateJobMs };
  }

  const jobStart = Date.now();
  await markDeliveryFailed(job, result.errorCode);
  const updateJobMs = Date.now() - jobStart;

  const refStart = Date.now();
  await updateMessageRef(job, {
    delivery_status: "failed",
    failed_at: new Date().toISOString(),
    provider_error_code: result.errorCode,
  });
  const updateRefMs = Date.now() - refStart;

  return { path: "failed", updateRefMs, updateJobMs };
}

type DeliveryScopeForensics = {
  phase1Ms: number;
  messageMs: number;
  accountMs: number;
  refMs: number;
  identityMs: number;
  embedFolded: boolean;
};

function isEmbedRelationshipError(error: {
  code?: string;
  message?: string;
} | null): boolean {
  if (!error) return false;
  if (error.code === "PGRST200" || error.code === "PGRST201") return true;
  return /could not find a relationship|more than one relationship/i.test(
    error.message ?? ""
  );
}

const MESSAGE_SCOPE_SELECT = [
  "id",
  "organization_id",
  "direction",
  "body",
  "in_reply_to_message_id",
  "channel_message_refs!channel_message_refs_message_org_fk(",
  "channel_identity_id,delivery_status,provider_message_id,direction,organization_id,",
  "channel_identities!channel_message_refs_identity_org_fk(",
  "id,external_address,organization_id)",
  ")",
].join("");

type EmbeddedIdentity = {
  id?: unknown;
  external_address?: unknown;
  organization_id?: unknown;
};

type EmbeddedRef = {
  channel_identity_id?: unknown;
  delivery_status?: unknown;
  provider_message_id?: unknown;
  direction?: unknown;
  organization_id?: unknown;
  channel_identities?: EmbeddedIdentity | EmbeddedIdentity[] | null;
};

function asEmbedList<T>(value: T | T[] | null | undefined): T[] {
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
}

function inboundTraceId(
  message: { in_reply_to_message_id?: unknown },
  outboundMessageId: string
): string {
  return typeof message.in_reply_to_message_id === "string" &&
    message.in_reply_to_message_id.length > 0
    ? message.in_reply_to_message_id
    : outboundMessageId;
}

async function loadTrustedDeliveryScope(
  job: ChannelDeliveryJob
): Promise<
  | {
      ok: true;
      account: ChannelAccount;
      body: string;
      destination: string;
      channelIdentityId: string;
      providerDestinationId: string | null;
      deliveryStatus: string | null;
      providerMessageId: string | null;
      traceId: string;
      forensics: DeliveryScopeForensics;
    }
  | {
      ok: false;
      errorCode: "TENANT_ACCESS_DENIED" | "CHANNEL_UNSUPPORTED";
      traceId: string | null;
      forensics: DeliveryScopeForensics;
    }
> {
  const supabase = await createClient();
  let messageMs = 0;
  let accountMs = 0;
  /* Zero means that query was not issued. The embed path folds ref and
     identity into the message request. */
  let refMs = 0;
  let identityMs = 0;
  let embedFolded = true;

  const phase1Start = Date.now();
  const [messageResult, accountResult] = await Promise.all([
    (async () => {
      const start = Date.now();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const result = await (supabase.from("messages") as any)
        .select(MESSAGE_SCOPE_SELECT)
        .eq("id", job.message_id)
        .eq("organization_id", job.organization_id)
        .maybeSingle();
      messageMs = Date.now() - start;
      return result;
    })(),
    (async () => {
      const start = Date.now();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const result = await (supabase.from("channel_accounts") as any)
        .select("id, organization_id, channel, status, provider_destination_id")
        .eq("id", job.channel_account_id)
        .eq("organization_id", job.organization_id)
        .maybeSingle();
      accountMs = Date.now() - start;
      return result;
    })(),
  ]);
  const phase1Ms = Date.now() - phase1Start;

  const forensicsBase = (): DeliveryScopeForensics => ({
    phase1Ms,
    messageMs,
    accountMs,
    refMs,
    identityMs,
    embedFolded,
  });

  const deny = (
    errorCode: "TENANT_ACCESS_DENIED" | "CHANNEL_UNSUPPORTED",
    traceId: string | null
  ) => ({
    ok: false as const,
    errorCode,
    traceId,
    forensics: forensicsBase(),
  });

  let message = messageResult.data;
  let resolvedMessageError = messageResult.error;
  if (resolvedMessageError && isEmbedRelationshipError(resolvedMessageError)) {
    logger.info("FORENSIC_DELIVERY_SCOPE_EMBED_FALLBACK", {
      messageId: job.message_id,
      organizationId: job.organization_id,
      code: resolvedMessageError.code ?? "EMBED_RELATIONSHIP",
    });
    const separated = await loadSeparatedMessageScope(supabase, job);
    messageMs += separated.messageMs;
    refMs = separated.refMs;
    identityMs = separated.identityMs;
    embedFolded = false;
    if (separated.ok) {
      message = separated.message;
      resolvedMessageError = null;
    } else {
      message = null;
    }
  }

  const messageTrusted =
    !resolvedMessageError &&
    message &&
    message.organization_id === job.organization_id &&
    message.direction === "outbound";
  if (!messageTrusted) {
    return deny("TENANT_ACCESS_DENIED", null);
  }
  const traceId: string = inboundTraceId(message, job.message_id);

  const { data: account, error: accountError } = accountResult;
  if (
    accountError ||
    !account ||
    account.organization_id !== job.organization_id ||
    account.status !== "active"
  ) {
    return deny("TENANT_ACCESS_DENIED", traceId);
  }

  if (!isExternalChannel(account.channel as string)) {
    return deny("TENANT_ACCESS_DENIED", traceId);
  }

  try {
    getDeliveryAdapter(account.channel as string);
  } catch (error) {
    if (error instanceof UnsupportedChannelError) {
      return deny("CHANNEL_UNSUPPORTED", traceId);
    }
    throw error;
  }

  const refs = asEmbedList<EmbeddedRef>(message.channel_message_refs).filter(
    (ref) =>
      ref.organization_id === job.organization_id &&
      ref.direction === "outbound" &&
      typeof ref.channel_identity_id === "string" &&
      ref.channel_identity_id.length > 0
  );
  if (refs.length !== 1) {
    return deny("TENANT_ACCESS_DENIED", traceId);
  }
  const ref = refs[0]!;
  const identities = asEmbedList(ref.channel_identities).filter(
    (identity) =>
      identity.organization_id === job.organization_id &&
      identity.id === ref.channel_identity_id &&
      typeof identity.external_address === "string" &&
      identity.external_address.length > 0
  );
  if (identities.length !== 1) {
    return deny("TENANT_ACCESS_DENIED", traceId);
  }
  const identity = identities[0]!;

  logger.info("FORENSIC_DELIVERY_SCOPE", {
    messageId: job.message_id,
    outboundMessageId: job.message_id,
    traceId,
    organizationId: job.organization_id,
    ok: true,
    phase1Parallel: true,
    phase1Ms,
    messageMs,
    accountMs,
    refMs,
    identityMs,
    scopeRefFoldedIntoMessageQuery: embedFolded,
    scopeIdentityFoldedIntoMessageQuery: embedFolded,
    totalMs: phase1Ms,
  });

  const providerDestinationId =
    typeof account.provider_destination_id === "string" &&
    account.provider_destination_id.length > 0
      ? account.provider_destination_id
      : null;

  return {
    ok: true,
    account: account as ChannelAccount,
    body: message.body as string,
    destination: identity.external_address as string,
    channelIdentityId: identity.id as string,
    providerDestinationId,
    deliveryStatus:
      typeof ref.delivery_status === "string" ? ref.delivery_status : null,
    providerMessageId:
      typeof ref.provider_message_id === "string"
        ? ref.provider_message_id
        : null,
    traceId,
    forensics: forensicsBase(),
  };
}

async function loadSeparatedMessageScope(
  supabase: Awaited<ReturnType<typeof createClient>>,
  job: ChannelDeliveryJob
): Promise<
  | {
      ok: true;
      message: Record<string, unknown>;
      messageMs: number;
      refMs: number;
      identityMs: number;
    }
  | {
      ok: false;
      messageMs: number;
      refMs: number;
      identityMs: number;
    }
> {
  let messageMs = 0;
  let refMs = 0;
  let identityMs = 0;
  const [messageResult, refResult] = await Promise.all([
    (async () => {
      const start = Date.now();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const result = await (supabase.from("messages") as any)
        .select("id, organization_id, direction, body, in_reply_to_message_id")
        .eq("id", job.message_id)
        .eq("organization_id", job.organization_id)
        .maybeSingle();
      messageMs = Date.now() - start;
      return result;
    })(),
    (async () => {
      const start = Date.now();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const result = await (supabase.from("channel_message_refs") as any)
        .select(
          "channel_identity_id, delivery_status, provider_message_id, direction, organization_id"
        )
        .eq("organization_id", job.organization_id)
        .eq("message_id", job.message_id)
        .eq("direction", "outbound")
        .maybeSingle();
      refMs = Date.now() - start;
      return result;
    })(),
  ]);

  const failed = {
    ok: false as const,
    messageMs,
    refMs,
    identityMs,
  };
  const plain = messageResult.data;
  const ref = refResult.data;
  if (
    messageResult.error ||
    refResult.error ||
    !plain ||
    plain.organization_id !== job.organization_id ||
    plain.direction !== "outbound" ||
    !ref ||
    ref.organization_id !== job.organization_id ||
    ref.direction !== "outbound" ||
    typeof ref.channel_identity_id !== "string"
  ) {
    return failed;
  }

  const identityStart = Date.now();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const identityResult = await (supabase.from("channel_identities") as any)
    .select("id, external_address, organization_id")
    .eq("id", ref.channel_identity_id)
    .eq("organization_id", job.organization_id)
    .maybeSingle();
  identityMs = Date.now() - identityStart;
  const identity = identityResult.data;
  if (
    identityResult.error ||
    !identity ||
    identity.organization_id !== job.organization_id ||
    identity.id !== ref.channel_identity_id ||
    typeof identity.external_address !== "string" ||
    identity.external_address.length === 0
  ) {
    return { ...failed, identityMs };
  }

  return {
    ok: true,
    message: {
      ...plain,
      channel_message_refs: [
        {
          ...ref,
          channel_identities: identity,
        },
      ],
    },
    messageMs,
    refMs,
    identityMs,
  };
}

async function markDeliveryCompleted(job: ChannelDeliveryJob): Promise<void> {
  await updateDeliveryJob(job, {
    status: "completed",
    locked_at: null,
    last_error_code: null,
    completed_at: new Date().toISOString(),
  });
}

async function markDeliveryRetry(
  job: ChannelDeliveryJob,
  code: string
): Promise<void> {
  const delayMs = channelDeliveryRetryDelaySeconds(job.attempt_count) * 1000;
  await updateDeliveryJob(job, {
    status: "pending",
    locked_at: null,
    last_error_code: code,
    available_at: new Date(Date.now() + delayMs).toISOString(),
    completed_at: null,
  });
}

async function markDeliveryFailed(
  job: ChannelDeliveryJob,
  code: string
): Promise<void> {
  await updateDeliveryJob(job, {
    status: "failed",
    locked_at: null,
    last_error_code: code,
    completed_at: new Date().toISOString(),
  });
}

async function updateDeliveryJob(
  job: ChannelDeliveryJob,
  patch: {
    status: ChannelDeliveryJob["status"];
    locked_at: string | null;
    last_error_code: string | null;
    completed_at?: string | null;
    available_at?: string;
  }
): Promise<void> {
  const supabase = await createClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (supabase.from("channel_delivery_jobs") as any)
    .update(patch)
    .eq("id", job.id)
    .eq("organization_id", job.organization_id);

  if (error) {
    logger.error("Failed to update channel delivery job", {
      organizationId: job.organization_id,
      code: error.code ?? "INTERNAL_ERROR",
    });
  }
}

async function updateMessageRef(
  job: ChannelDeliveryJob,
  patch: Record<string, unknown>
): Promise<void> {
  const supabase = await createClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (supabase.from("channel_message_refs") as any)
    .update(patch)
    .eq("organization_id", job.organization_id)
    .eq("message_id", job.message_id);

  if (error) {
    logger.error("Failed to update channel message ref", {
      organizationId: job.organization_id,
      code: error.code ?? "INTERNAL_ERROR",
    });
  }
}