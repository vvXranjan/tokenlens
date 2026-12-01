import { eq, sql } from "drizzle-orm";
import type { SegmentType } from "@tokenlens/core";
import { getDb } from "../db/client";
import { approvals, incidents, requests, runs, tokenSegments, toolCalls } from "../db/schema";
import type { OpenAIUsage } from "./sse";

/** Everything the proxy learned about one call. Never holds the API key. */
export interface TraceRecord {
  externalRunId: string | null;
  agentName: string;
  stepId: string | null;
  provider: string;
  model: string;
  status:
    | "ok"
    | "error"
    | "blocked_loop"
    | "blocked_budget"
    | "blocked_step_limit"
    | "blocked_tool_denied"
    | "blocked_approval";
  httpStatus: number | null;
  errorMessage: string | null;
  promptHash: string;
  usage: OpenAIUsage | undefined;
  costMicroUsd: number;
  priced: boolean;
  latencyMs: number;
  timeToFirstTokenMs: number | null;
  toolCalls: { toolName: string; normalizedArgsHash: string }[];
  /** Estimated token split of the prompt. Hashes only, never text. */
  segments: {
    type: SegmentType;
    position: number;
    estimatedTokenCount: number;
    contentHash: string;
  }[];
  /** Set when a guardrail fired on this call. */
  incident?: {
    type: "loop_detected" | "budget_exceeded" | "step_limit_exceeded" | "tool_denied" | "approval_required";
    detail: Record<string, unknown>;
  };
  /** Set when the run should be marked stopped. */
  stopRun?: "stopped_loop" | "stopped_budget";
  /** Opens a pending approval for the run (ignored if one exists). */
  requestApproval?: { spentMicroUsd: number; thresholdMicroUsd: number };
  /** Semantic cache outcome for this call. */
  semanticCache?: { status: "hit" | "miss" | "skipped"; similarity?: number | null; reason?: string; entryId?: string };
  /** Prompt-cache findings for this call: kinds and hashes, no text. */
  promptFindings?: Record<string, unknown>;
}

/** Provider usage mapped to the provider_* columns. Missing stays null. */
export function usageColumns(usage: OpenAIUsage | undefined) {
  return {
    providerInputTokens: usage?.prompt_tokens ?? null,
    providerOutputTokens: usage?.completion_tokens ?? null,
    providerCachedInputTokens: usage?.prompt_tokens_details?.cached_tokens ?? null,
    providerReasoningTokens:
      usage?.completion_tokens_details?.reasoning_tokens ?? null,
  };
}

export async function writeTrace(record: TraceRecord): Promise<void> {
  const db = getDb();
  await db.transaction(async (tx) => {
    const [run] = await tx
      .insert(runs)
      .values({ externalRunId: record.externalRunId, agentName: record.agentName })
      .onConflictDoUpdate({
        target: runs.externalRunId,
        // No-op update so RETURNING gives the existing run's id.
        set: { externalRunId: sql`excluded.external_run_id` },
      })
      .returning({ id: runs.id });
    if (!run) throw new Error("run upsert returned no row");

    const [request] = await tx
      .insert(requests)
      .values({
        runId: run.id,
        agentName: record.agentName,
        stepId: record.stepId,
        provider: record.provider,
        model: record.model,
        status: record.status,
        httpStatus: record.httpStatus,
        errorMessage: record.errorMessage,
        promptHash: record.promptHash,
        promptFindings: record.promptFindings ?? null,
        semanticCache: record.semanticCache ?? null,
        ...usageColumns(record.usage),
        costMicroUsd: record.costMicroUsd,
        priced: record.priced,
        latencyMs: record.latencyMs,
        timeToFirstTokenMs: record.timeToFirstTokenMs,
      })
      .returning({ id: requests.id });
    if (!request) throw new Error("request insert returned no row");

    if (record.segments.length > 0) {
      await tx
        .insert(tokenSegments)
        .values(
          record.segments.map((seg) => ({
            requestId: request.id,
            segmentType: seg.type,
            position: seg.position,
            estimatedTokenCount: seg.estimatedTokenCount,
            contentHash: seg.contentHash,
          })),
        );
    }

    if (record.incident) {
      await tx.insert(incidents).values({
        runId: run.id,
        type: record.incident.type,
        detail: { ...record.incident.detail, requestId: request.id },
      });
    }

    if (record.requestApproval) {
      await tx
        .insert(approvals)
        .values({ runId: run.id, ...record.requestApproval })
        .onConflictDoNothing({ target: approvals.runId });
    }

    if (record.stopRun) {
      await tx
        .update(runs)
        .set({ status: record.stopRun, endedAt: new Date() })
        .where(eq(runs.id, run.id));
    }

    if (record.toolCalls.length > 0) {
      await tx.insert(toolCalls).values(
        record.toolCalls.map((t) => ({
          runId: run.id,
          requestId: request.id,
          toolName: t.toolName,
          normalizedArgsHash: t.normalizedArgsHash,
        })),
      );
    }
  });
}
