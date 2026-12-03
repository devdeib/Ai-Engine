/**
 * Server-side AI execution. The browser never calls the LLM.
 *
 * Pipeline:
 *   authorize → load conversation/messages → eligibility decision
 *     → (skipped | escalated) without an LLM call
 *     → build context → prompt → provider loop (optional tools)
 *     → validate output → rebuild snapshot → advisory analysis
 *     → server-owned recommendation → isolated execution gate
 *     → insert AI message → record activity
 *
 * Identity (organizationId, userId, conversationId) comes from trusted
 * route context. Actor type is always "ai" for generated messages.
 */
import "server-only";
import { createClient } from "@/lib/supabase/server";
import { ConflictError, ValidationError } from "@/lib/errors";
import { assertOrganizationEntitlement } from "@/modules/entitlements/enforce";
import { requireOrgMembership } from "@/modules/organizations/queries";
import {
  getConversation,
  listRecentConversationMessages,
} from "@/modules/conversations/queries";
import { recordLeadActivity } from "@/modules/leads/activities/queries";
import { aiResponseGeneratedContent } from "@/modules/leads/activities/activity-content";
import { buildAiContext } from "@/modules/ai/context";
import { decideAiAction } from "@/modules/ai/decisions";
import { getSalesAgentPrompt } from "@/modules/ai/prompts";
import {
  assessRealEstateDomain,
  REAL_ESTATE_DOMAIN_REFUSAL,
} from "@/modules/ai/domain/gate";
import { createAiProvider } from "@/modules/ai/providers";
import {
  normalizeProviderTurn,
  type AiProvider,
} from "@/modules/ai/providers/types";
import { validateAiReply } from "@/modules/ai/schema";
import {
  AI_CONTEXT_MESSAGE_LIMIT,
  AI_MAX_TOOL_CALLS,
  type AiContext,
  type AiExecutionResult,
  type AiPipelineSnapshot,
  type AiProviderHistoryItem,
  type AiSkipReason,
} from "@/modules/ai/types";
import { AiToolError } from "@/modules/ai/errors";
import { listAiToolDescriptors, runAiToolCall } from "@/modules/ai/tools";
import type { AiToolContext } from "@/modules/ai/tools/types";
import type { AiSalesAnalysis, Message } from "@/lib/db/types";
import { buildPipelineSnapshot } from "@/modules/ai/pipeline";
import { persistAiSalesAnalysis } from "@/modules/ai/analysis/persist";
import { validateAiSalesAnalysis } from "@/modules/ai/analysis/schema";
import { getSalesAnalysisPrompt } from "@/modules/ai/analysis/prompt";
import { AiSalesAnalysisError } from "@/modules/ai/analysis/errors";
import {
  AI_SALES_ANALYSIS_SCHEMA_VERSION,
} from "@/modules/ai/analysis/constants";
import { persistAiSalesRecommendation } from "@/modules/ai/recommendation/persist";
import {
  conservativeRecommendation,
  recommend,
} from "@/modules/ai/recommendation/policy";
import { AiSalesRecommendationError } from "@/modules/ai/recommendation/errors";
import { AI_SALES_RECOMMENDATION_POLICY_V1 } from "@/modules/ai/recommendation/constants";
import type { AiSalesRecommendationDecision } from "@/modules/ai/recommendation/schema";
import { executeFromRecommendation } from "@/modules/ai/execution/execute";
import { AiSalesRecommendationExecutionError } from "@/modules/ai/execution/errors";
import { logger } from "@/lib/logger";
import { emitZeusE2ELatency, recordStage } from "@/lib/latency-trace";
import {
  auditActorFromPrincipal,
  principalUserId,
  type AiExecutionPrincipal,
} from "@/modules/ai/principal";
import { enqueueOutboundDeliveryIfExternal } from "@/modules/channels/delivery/enqueue";
import { processDueChannelDeliveryJobs } from "@/modules/channels/delivery/worker";

function isUniqueViolation(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === "23505" ||
    /duplicate key|unique constraint/i.test(error.message ?? "")
  );
}

async function recoverOutboundDeliveryIfNeeded(input: {
  organizationId: string;
  conversation: {
    channel: string;
    channel_account_id: string | null;
    channel_identity_id: string | null;
  };
  messages: Message[];
  reason: AiSkipReason;
}): Promise<void> {
  if (input.reason !== "already_replied" && input.reason !== "latest_outbound") {
    return;
  }

  const latestOutbound = [...input.messages]
    .reverse()
    .find((message) => message.direction === "outbound");
  if (!latestOutbound) {
    return;
  }

  await enqueueOutboundDeliveryIfExternal({
    organizationId: input.organizationId,
    conversation: input.conversation,
    messageId: latestOutbound.id,
  });
}

export interface ProcessConversationMessageOptions {
  provider?: AiProvider;
}

export async function processConversationMessage(
  organizationId: string,
  conversationId: string,
  principal: AiExecutionPrincipal,
  options: ProcessConversationMessageOptions = {}
): Promise<AiExecutionResult> {
  await assertOrganizationEntitlement(organizationId);

  const userId = principalUserId(principal);
  if (principal.kind === "operator") {
    await requireOrgMembership(organizationId, principal.userId);
  }

  /* Conversation and recent messages load concurrently. Membership still runs
     for operator callers. The message query stays scoped by organization_id
     and conversation_id; getConversation is the existence gate for this turn. */
  const loadStart = Date.now();
  let convDuration = 0;
  let msgDuration = 0;
  const [conversation, messages] = await Promise.all([
    (async () => {
      const start = Date.now();
      const result = await getConversation(
        organizationId,
        userId,
        conversationId
      );
      convDuration = Date.now() - start;
      return result;
    })(),
    (async () => {
      const start = Date.now();
      const result = await listRecentConversationMessages(
        organizationId,
        userId,
        conversationId,
        AI_CONTEXT_MESSAGE_LIMIT,
        { conversationAlreadyVerified: true }
      );
      msgDuration = Date.now() - start;
      return result;
    })(),
  ]);
  const loadWallMs = Date.now() - loadStart;

  const actor = auditActorFromPrincipal(
    principal,
    conversation.channel_identity_id
  );
  if (principal.kind === "channel_ingress" && !actor.channelIdentityId) {
    throw new ValidationError("channel_ingress requires a channel identity");
  }

  const decision = decideAiAction({ conversation, messages });
  /* For latency tracing: use the inbound message id if responding. */
  const traceId = decision.action === "respond" ? decision.inboundMessageId : null;
  if (traceId) {
    recordStage(traceId, "conversation_messages_loaded");
    logger.info("FORENSIC_CONVERSATION_MESSAGES_LOAD", {
      traceId,
      organizationId,
      conversationId,
      getConversationMs: convDuration,
      listMessagesMs: msgDuration,
      totalMs: loadWallMs,
      messageCount: messages.length,
      sequential: false,
      parallel: true,
    });
  }
  if (decision.action === "skip") {
    await recoverOutboundDeliveryIfNeeded({
      organizationId,
      conversation,
      messages,
      reason: decision.reason,
    });
    const skippedInbound = [...messages]
      .reverse()
      .find((message) => message.direction === "inbound");
    if (skippedInbound) {
      emitZeusE2ELatency(skippedInbound.id, {
        outcome: decision.reason === "requires_human" ? "escalated" : "skipped",
      });
    }
    if (decision.reason === "requires_human") {
      return { outcome: "escalated", reason: "requires_human" };
    }
    return { outcome: "skipped", reason: decision.reason };
  }

  if (traceId) recordStage(traceId, "context_construction_start");
  const provider = options.provider ?? createAiProvider();
  const latestInbound = messages.find(
    (message) => message.id === decision.inboundMessageId
  );
  const contextStarted = Date.now();
  const [context, domainGate] = await Promise.all([
    buildAiContext({
      organizationId,
      userId,
      conversationId,
      inboundMessageId: decision.inboundMessageId,
      preloadedConversation: conversation,
      preloadedMessages: messages,
    }),
    assessRealEstateDomain(provider, {
      recentMessages: messages.slice(-6).map((message) => ({
        direction: message.direction,
        body: message.body,
      })),
      latestBody: latestInbound?.body ?? "",
      traceId: traceId ?? undefined,
    }),
  ]);
  const contextLoadMs = Date.now() - contextStarted;
  if (traceId) recordStage(traceId, "context_construction_done");
  if (traceId) {
    logger.info("DOMAIN_GATE", {
      organizationId,
      traceId,
      decision: domainGate.decision,
      durationMs: domainGate.durationMs,
      contextLoadMs,
      overlappedWithContextLoad: true,
      recentMessageCount: Math.min(6, messages.length),
      latestBodyChars: (latestInbound?.body ?? "").length,
    });
  }
  const prompt = getSalesAgentPrompt();
  const tools = listAiToolDescriptors();
  const history: AiProviderHistoryItem[] = [];
  const toolContext: AiToolContext = {
    organizationId,
    userId,
    triggerSource: actor.triggerSource,
    channelIdentityId: actor.channelIdentityId,
    conversationId,
    leadId: conversation.lead_id,
    inboundMessageId: decision.inboundMessageId,
  };

  let toolCallCount = 0;
  let body: string;
  let openaiCallIndex = 0;
  let modelMs = 0;
  let toolMs = 0;
  const salesStarted = Date.now();

  if (domainGate.decision === "out_of_scope") {
    body = REAL_ESTATE_DOMAIN_REFUSAL;
    if (traceId) recordStage(traceId, "domain_refused");
  } else for (;;) {
    openaiCallIndex += 1;
    const callPurpose = openaiCallIndex === 1 ? "sales_agent" : `sales_agent_after_tool_${openaiCallIndex - 1}`;
    if (traceId) recordStage(traceId, `openai_request_${openaiCallIndex}_start`);
    const modelStarted = Date.now();
    const generated = await provider.generateResponse({
      systemPrompt: prompt.systemPrompt,
      promptVersion: prompt.version,
      context,
      tools,
      history,
      _traceId: traceId ?? undefined,
      _tracePurpose: callPurpose,
    });
    modelMs += Date.now() - modelStarted;
    if (traceId) recordStage(traceId, `openai_response_${openaiCallIndex}_received`);
    const turn = normalizeProviderTurn(generated);

    if (turn.type === "text") {
      body = validateAiReply(turn.text);
      if (traceId) recordStage(traceId, "final_response_generated");
      break;
    }

    toolCallCount += 1;
    if (toolCallCount > AI_MAX_TOOL_CALLS) {
      throw new AiToolError("AI_TOOL_LIMIT_EXCEEDED");
    }

    if (traceId) recordStage(traceId, `tool_execution_start_${turn.name}`);
    const toolStarted = Date.now();
    const result = await runAiToolCall(turn, toolContext);
    toolMs += Date.now() - toolStarted;
    if (traceId) recordStage(traceId, `tool_execution_done_${turn.name}`);
    history.push({ role: "assistant", turn });
    history.push({
      role: "tool",
      id: turn.id,
      name: turn.name,
      result,
    });
  }
  const salesLoopMs = Date.now() - salesStarted;

  /* ------------------------------------------------------------------ */
  /* Persist the AI message and enqueue delivery BEFORE advisory work.   */
  /* Advisory analysis, recommendation, and execution are non-blocking  */
  /* CRM enrichment — they must not delay the customer-facing response. */
  /* ------------------------------------------------------------------ */

  if (traceId) recordStage(traceId, "message_persist_start");
  const persistStarted = Date.now();
  const supabase = await createClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase.from("messages") as any)
    .insert({
      organization_id: organizationId,
      conversation_id: conversationId,
      author_user_id: null,
      author_type: "ai",
      direction: "outbound",
      body,
      in_reply_to_message_id: decision.inboundMessageId,
    })
    .select("id")
    .single();

  if (isUniqueViolation(error)) {
    throw new ConflictError("An AI reply already exists for this message");
  }
  if (error || !data) {
    throw new Error("Failed to persist AI message");
  }
  const outboundPersistMs = Date.now() - persistStarted;
  if (traceId) recordStage(traceId, "message_persisted");

  /* Activity logging and conversation recency bump are independent. */
  const postPersistStart = Date.now();
  let activityDuration = 0;
  let bumpDuration = 0;
  const [activity, bump] = await Promise.all([
    (async () => {
      const start = Date.now();
      const result = await recordLeadActivity({
        organizationId,
        userId,
        leadId: conversation.lead_id,
        type: "ai",
        content: aiResponseGeneratedContent(),
        leadAlreadyVerified: true,
      });
      activityDuration = Date.now() - start;
      return result;
    })(),
    (async () => {
      const start = Date.now();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const result = await (supabase.from("conversations") as any)
        .update({ updated_at: new Date().toISOString() })
        .eq("id", conversationId)
        .eq("organization_id", organizationId)
        .select("id")
        .single();
      bumpDuration = Date.now() - start;
      return result;
    })(),
  ]);

  if (bump.error) {
    throw new Error("Failed to update conversation recency");
  }
  const postPersistWallMs = Date.now() - postPersistStart;

  if (traceId) {
    recordStage(traceId, "delivery_enqueue_start");
    logger.info("FORENSIC_POST_PERSIST_GAP", {
      traceId,
      organizationId,
      conversationId,
      recordActivityMs: activityDuration,
      conversationBumpMs: bumpDuration,
      totalGapMs: postPersistWallMs,
      sequential: false,
      parallel: true,
    });
  }
  const message = data as Pick<Message, "id">;
  const enqueueStarted = Date.now();
  await enqueueOutboundDeliveryIfExternal({
    organizationId,
    conversation,
    messageId: message.id,
  });
  const deliveryEnqueueMs = Date.now() - enqueueStarted;
  if (traceId) recordStage(traceId, "delivery_enqueued");

  /* ------------------------------------------------------------------ */
  /* Drain delivery NOW. The durable delivery job is already persisted.  */
  /* This sends the customer-facing message via the channel API (e.g.   */
  /* Telegram, WhatsApp) before advisory analysis starts.               */
  /* The drain is scoped to this organization and is idempotent.        */
  /* ------------------------------------------------------------------ */
  if (traceId) recordStage(traceId, "customer_delivery_drain_start");
  logger.info("CUSTOMER_DELIVERY_STARTED", {
    organizationId,
    conversationId,
    traceId: traceId ?? "no-trace",
  });
  const deliveryStarted = Date.now();
  await processDueChannelDeliveryJobs({
    organizationId,
    useAdminClient: true,
  });
  const deliveryDrainMs = Date.now() - deliveryStarted;
  if (traceId) recordStage(traceId, "customer_delivery_drain_done");
  logger.info("AI_TURN_TIMING", {
    organizationId,
    traceId: traceId ?? "no-trace",
    domainGateMs: domainGate.durationMs,
    contextLoadMs,
    modelMs,
    toolMs,
    salesLoopMs,
    deliveryDrainMs,
    domainDecision: domainGate.decision,
    domainGateOverlappedWithContext: true,
    deliveryDrainIncludesClaim: true,
    deliveryDrainMayIncludeOtherDueJobs: true,
  });
  if (traceId) {
    emitZeusE2ELatency(traceId, {
      contextLoadMs,
      domainGateMs: domainGate.durationMs,
      modelMs,
      toolMs,
      outboundPersistMs,
      postPersistMs: postPersistWallMs,
      deliveryEnqueueMs,
      deliveryDrainMs,
      domainDecision: domainGate.decision,
      outcome: "responded",
    });
  }
  logger.info("CUSTOMER_DELIVERY_COMPLETED", {
    organizationId,
    conversationId,
    traceId: traceId ?? "no-trace",
  });

  /* ------------------------------------------------------------------ */
  /* Advisory analysis, recommendation, and execution run AFTER delivery */
  /* is complete. The customer has already received the response.        */
  /* Failures here are logged but never block the responded outcome.     */
  /* ------------------------------------------------------------------ */

  const inbound = messages.find((m) => m.id === decision.inboundMessageId);
  if (traceId) recordStage(traceId, "advisory_start");
  try {
    if (traceId) recordStage(traceId, "pipeline_snapshot_start");
    const pipeline = await buildPipelineSnapshot({
      organizationId,
      leadId: conversation.lead_id,
      conversationId,
      leadStatus: context.lead.status,
      conversationStatus: context.conversation.status,
      requiresHuman: context.conversation.requiresHuman,
      aiPausedAt: context.conversation.aiPausedAt,
      contactEmailPresent: Boolean(
        context.lead.email && context.lead.email.trim()
      ),
      contactPhonePresent: Boolean(
        context.lead.phone && context.lead.phone.trim()
      ),
      messages: context.messages.map((m) => ({
        direction: m.direction,
        createdAt: m.createdAt,
      })),
    });
    if (traceId) recordStage(traceId, "pipeline_snapshot_done");
    context.pipeline = pipeline;

    if (traceId) recordStage(traceId, "advisory_analysis_start");
    const analysisRow = await recordAdvisoryAnalysis({
      provider,
      context,
      pipeline,
      conversationId,
      organizationId,
      userId,
      triggerSource: actor.triggerSource,
      channelIdentityId: actor.channelIdentityId,
      leadId: conversation.lead_id,
      inboundMessageId: decision.inboundMessageId,
      inboundMessageCreatedAt: inbound?.created_at ?? new Date().toISOString(),
      draftReply: body,
    });
    if (traceId) recordStage(traceId, "advisory_analysis_done");

    if (traceId) recordStage(traceId, "recommendation_start");
    await recordSalesRecommendation({
      pipeline,
      analysisRow,
      conversationId,
      organizationId,
      userId,
      triggerSource: actor.triggerSource,
      channelIdentityId: actor.channelIdentityId,
      leadId: conversation.lead_id,
      inboundMessageId: decision.inboundMessageId,
      inboundMessageCreatedAt: inbound?.created_at ?? new Date().toISOString(),
    });
    if (traceId) recordStage(traceId, "recommendation_done");

    if (traceId) recordStage(traceId, "execution_gate_start");
    await runRecommendationExecution({
      organizationId,
      userId,
      triggerSource: actor.triggerSource,
      channelIdentityId: actor.channelIdentityId,
      conversationId,
      leadId: conversation.lead_id,
      inboundMessageId: decision.inboundMessageId,
      analysisPayload:
        analysisRow?.status === "recorded"
          ? validateAiSalesAnalysis(analysisRow.payload)
          : null,
    });
    if (traceId) recordStage(traceId, "execution_gate_done");
  } catch {
    logger.error("Post-response advisory processing failed", {
      organizationId,
      conversationId,
      code: "ADVISORY_PROCESSING_FAILED",
    });
  }
  if (traceId) recordStage(traceId, "advisory_done");

  return {
    outcome: "responded",
    messageId: message.id,
    activityId: activity.id,
  };
}

async function recordAdvisoryAnalysis(input: {
  provider: AiProvider;
  context: AiContext;
  pipeline: AiPipelineSnapshot;
  organizationId: string;
  userId: string | null;
  triggerSource: "operator" | "channel_ingress";
  channelIdentityId: string | null;
  conversationId: string;
  leadId: string;
  inboundMessageId: string;
  inboundMessageCreatedAt: string;
  draftReply: string;
}): Promise<AiSalesAnalysis | null> {
  try {
    input.context.pipeline = input.pipeline;

    let payload = null;
    let errorCode: "AI_MALFORMED_ANALYSIS" | "AI_PROVIDER_ERROR" | null =
      "AI_MALFORMED_ANALYSIS";

    if (typeof input.provider.generateSalesAnalysis === "function") {
      try {
        const analysisPrompt = getSalesAnalysisPrompt();
        const raw = await input.provider.generateSalesAnalysis({
          systemPrompt: analysisPrompt.systemPrompt,
          promptVersion: analysisPrompt.version,
          schemaVersion: AI_SALES_ANALYSIS_SCHEMA_VERSION,
          context: input.context,
          draftReply: input.draftReply,
        });
        payload = validateAiSalesAnalysis(raw);
        errorCode = payload ? null : "AI_MALFORMED_ANALYSIS";
      } catch (error) {
        payload = null;
        errorCode =
          error instanceof AiSalesAnalysisError
            ? error.code
            : "AI_PROVIDER_ERROR";
      }
    }

    return await persistAiSalesAnalysis({
      organizationId: input.organizationId,
      userId: input.userId,
      triggerSource: input.triggerSource,
      channelIdentityId: input.channelIdentityId,
      conversationId: input.conversationId,
      leadId: input.leadId,
      inboundMessageId: input.inboundMessageId,
      inboundMessageCreatedAt: input.inboundMessageCreatedAt,
      providerName: input.provider.name,
      pipeline: input.pipeline,
      payload,
      errorCode,
    });
  } catch (error) {
    logger.error("Advisory sales analysis failed", {
      organizationId: input.organizationId,
      userId: input.userId,
      conversationId: input.conversationId,
      code:
        error instanceof AiSalesAnalysisError
          ? error.code
          : "AI_MALFORMED_ANALYSIS",
    });
    return null;
  }
}

async function recordSalesRecommendation(input: {
  pipeline: AiPipelineSnapshot;
  analysisRow: AiSalesAnalysis | null;
  organizationId: string;
  userId: string | null;
  triggerSource: "operator" | "channel_ingress";
  channelIdentityId: string | null;
  conversationId: string;
  leadId: string;
  inboundMessageId: string;
  inboundMessageCreatedAt: string;
}): Promise<void> {
  try {
    const analysisPayload =
      input.analysisRow?.status === "recorded"
        ? validateAiSalesAnalysis(input.analysisRow.payload)
        : null;

    let decision: AiSalesRecommendationDecision;
    let errorCode: "AI_RECOMMENDATION_FAILED" | null = null;
    try {
      decision = recommend(input.pipeline, analysisPayload);
    } catch (error) {
      logger.error("Sales recommendation policy failed", {
        organizationId: input.organizationId,
        userId: input.userId,
        conversationId: input.conversationId,
        code:
          error instanceof AiSalesRecommendationError
            ? error.code
            : "AI_RECOMMENDATION_FAILED",
      });
      errorCode = "AI_RECOMMENDATION_FAILED";
      try {
        decision = conservativeRecommendation(input.pipeline);
      } catch {
        decision = {
          recommendedAction: "wait_for_customer",
          reasonCodes: ["analysis_unavailable"],
          requiresHumanApproval: false,
          mappedToolName: null,
        };
      }
    }

    const stored = await persistAiSalesRecommendation({
      organizationId: input.organizationId,
      userId: input.userId,
      triggerSource: input.triggerSource,
      channelIdentityId: input.channelIdentityId,
      conversationId: input.conversationId,
      leadId: input.leadId,
      inboundMessageId: input.inboundMessageId,
      inboundMessageCreatedAt: input.inboundMessageCreatedAt,
      analysisId: input.analysisRow?.id ?? null,
      analysisStatus: input.analysisRow?.status ?? null,
      analysisPayload,
      pipeline: input.pipeline,
      decision,
      errorCode,
    });

    if (stored) {
      logger.info("AI sales recommendation recorded", {
        organizationId: input.organizationId,
        userId: input.userId,
        conversationId: input.conversationId,
        recommendedAction: stored.recommended_action,
        status: stored.status,
        policyVersion: AI_SALES_RECOMMENDATION_POLICY_V1,
      });
    }
  } catch (error) {
    logger.error("Advisory sales recommendation failed", {
      organizationId: input.organizationId,
      userId: input.userId,
      conversationId: input.conversationId,
      code:
        error instanceof AiSalesRecommendationError
          ? error.code
          : "AI_RECOMMENDATION_FAILED",
    });
  }
}

async function runRecommendationExecution(input: {
  organizationId: string;
  userId: string | null;
  triggerSource: "operator" | "channel_ingress";
  channelIdentityId: string | null;
  conversationId: string;
  leadId: string;
  inboundMessageId: string;
  analysisPayload: ReturnType<typeof validateAiSalesAnalysis>;
}): Promise<void> {
  try {
    await executeFromRecommendation(input);
  } catch (error) {
    logger.error("AI sales recommendation execution failed", {
      organizationId: input.organizationId,
      userId: input.userId,
      conversationId: input.conversationId,
      code:
        error instanceof AiSalesRecommendationExecutionError
          ? error.code
          : "AI_RECOMMENDATION_EXECUTION_FAILED",
    });
  }
}
