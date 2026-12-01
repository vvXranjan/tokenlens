import { sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { requests, runs, toolCalls } from "../db/schema";
import type { OpenAIUsage } from "./sse";

/** Everything the proxy learned about one call. Never holds the API key. */
export interface TraceRecord {
  externalRunId: string | null;
  agentName: string;
  stepId: string | null;
  provider: string;
  model: string;
  status: "ok" | "error";
  httpStatus: number | null;
  errorMessage: string | null;
  promptHash: string;
  usage: OpenAIUsage | undefined;
  costMicroUsd: number;
  priced: boolean;
  latencyMs: number;
  timeToFirstTokenMs: number | null;
  toolCalls: { toolName: string; normalizedArgsHash: string }[];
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
        ...usageColumns(record.usage),
        costMicroUsd: record.costMicroUsd,
        priced: record.priced,
        latencyMs: record.latencyMs,
        timeToFirstTokenMs: record.timeToFirstTokenMs,
      })
      .returning({ id: requests.id });
    if (!request) throw new Error("request insert returned no row");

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
