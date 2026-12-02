import { describeError } from "../lib/errors";
import { asc, count, desc, eq, isNotNull, sql } from "drizzle-orm";
import { getDb } from "./client";
import { incidents, requests, runs, tokenSegments } from "./schema";

const costSum = sql<number>`coalesce(sum(${requests.costMicroUsd}), 0)::bigint`.mapWith(Number);
const inputSum = sql<number>`coalesce(sum(${requests.providerInputTokens}), 0)::bigint`.mapWith(Number);
const cachedSum = sql<number>`coalesce(sum(${requests.providerCachedInputTokens}), 0)::bigint`.mapWith(Number);
const outputSum = sql<number>`coalesce(sum(${requests.providerOutputTokens}), 0)::bigint`.mapWith(Number);
// Only successful calls can be "unpriced": failed and blocked calls are not
// billed by the provider (or never reached it).
const unpricedCount = sql<number>`count(*) filter (where not ${requests.priced} and ${requests.status} = 'ok')`.mapWith(Number);
const reasoningSum = sql<number>`coalesce(sum(${requests.providerReasoningTokens}), 0)::bigint`.mapWith(Number);
// Output tokens only from calls that report reasoning, so the share is not diluted.
const outputWithReasoningSum = sql<number>`coalesce(sum(${requests.providerOutputTokens}) filter (where ${requests.providerReasoningTokens} is not null), 0)::bigint`.mapWith(Number);

// Each page issues its queries in parallel: one round trip to the database
// instead of several in a row (this matters when the DB is far away).
export async function overviewTotals() {
  const db = getDb();
  const [[req], [run], [inc]] = await Promise.all([
    db
      .select({
        requests: count(),
        cost: costSum,
        inputTokens: inputSum,
        cachedInputTokens: cachedSum,
        outputTokens: outputSum,
        reasoningTokens: reasoningSum,
        outputWithReasoning: outputWithReasoningSum,
        unpriced: unpricedCount,
        // 429s: the client's retries after a rate limit; not billed, not agent steps.
        rateLimited: sql<number>`count(*) filter (where ${requests.httpStatus} = 429)`.mapWith(Number),
      })
      .from(requests),
    db.select({ runs: count() }).from(runs),
    db
      .select({
        incidents: count(),
        loopIncidents: sql<number>`count(*) filter (where ${incidents.type} = 'loop_detected')`.mapWith(Number),
        // Only incidents where a guardrail refused the call (a flagged secret is not a block).
        guardrailBlocks: sql<number>`count(*) filter (where ${incidents.type} in ('budget_exceeded', 'step_limit_exceeded', 'tool_denied', 'approval_required'))`.mapWith(Number),
        secretsFlagged: sql<number>`count(*) filter (where ${incidents.type} = 'secret_detected')`.mapWith(Number),
      })
      .from(incidents),
  ]);
  return {
    ...req!,
    runs: run!.runs,
    incidents: inc!.incidents,
    loopIncidents: inc!.loopIncidents,
    guardrailBlocks: inc!.guardrailBlocks,
    secretsFlagged: inc!.secretsFlagged,
  };
}

/** Requests and input tokens per UTC day for the last `days` days. */
export async function dailyUsage(days = 14) {
  const day = sql<string>`to_char(date_trunc('day', ${requests.createdAt} at time zone 'UTC'), 'YYYY-MM-DD')`;
  return getDb()
    .select({
      day,
      requests: count(),
      inputTokens: inputSum,
      cachedInputTokens: cachedSum,
      cost: costSum,
    })
    .from(requests)
    .where(sql`${requests.createdAt} >= now() - make_interval(days => ${days})`)
    .groupBy(day)
    .orderBy(day);
}

export async function costByAgent() {
  return getDb()
    .select({
      agentName: requests.agentName,
      requests: count(),
      cost: costSum,
      inputTokens: inputSum,
      outputTokens: outputSum,
      unpriced: unpricedCount,
    })
    .from(requests)
    .groupBy(requests.agentName)
    .orderBy(desc(costSum));
}

export async function recentRuns(limit = 25) {
  const db = getDb();
  const totals = db
    .select({
      runId: requests.runId,
      requests: count().as("requests"),
      cost: sql<number>`coalesce(sum(${requests.costMicroUsd}), 0)::bigint`.as("cost"),
      inputTokens: sql<number>`coalesce(sum(${requests.providerInputTokens}), 0)::bigint`.as("input_tokens"),
    })
    .from(requests)
    .groupBy(requests.runId)
    .as("totals");
  return db
    .select({
      id: runs.id,
      externalRunId: runs.externalRunId,
      agentName: runs.agentName,
      status: runs.status,
      startedAt: runs.startedAt,
      requests: sql<number>`coalesce(${totals.requests}, 0)`.mapWith(Number),
      cost: sql<number>`coalesce(${totals.cost}, 0)`.mapWith(Number),
      inputTokens: sql<number>`coalesce(${totals.inputTokens}, 0)`.mapWith(Number),
    })
    .from(runs)
    .leftJoin(totals, eq(totals.runId, runs.id))
    .orderBy(desc(runs.startedAt))
    .limit(limit);
}

export async function runDetail(runId: string) {
  const db = getDb();
  const [[run], reqs, segs, runIncidents] = await Promise.all([
    db.select().from(runs).where(eq(runs.id, runId)),
    db.select().from(requests).where(eq(requests.runId, runId)).orderBy(asc(requests.createdAt)),
    db
      .select({
        id: tokenSegments.id,
        requestId: tokenSegments.requestId,
        segmentType: tokenSegments.segmentType,
        position: tokenSegments.position,
        estimatedTokenCount: tokenSegments.estimatedTokenCount,
        contentHash: tokenSegments.contentHash,
      })
      .from(tokenSegments)
      .innerJoin(requests, eq(requests.id, tokenSegments.requestId))
      .where(eq(requests.runId, runId))
      .orderBy(asc(tokenSegments.position)),
    db.select().from(incidents).where(eq(incidents.runId, runId)).orderBy(desc(incidents.createdAt)),
  ]);
  if (!run) return null;
  return { run, requests: reqs, segments: segs, incidents: runIncidents };
}

export async function recentIncidents(limit = 50) {
  return getDb()
    .select({
      id: incidents.id,
      type: incidents.type,
      detail: incidents.detail,
      createdAt: incidents.createdAt,
      runId: runs.id,
      externalRunId: runs.externalRunId,
      agentName: runs.agentName,
    })
    .from(incidents)
    .innerJoin(runs, eq(runs.id, incidents.runId))
    .orderBy(desc(incidents.createdAt))
    .limit(limit);
}

export async function recentRagRequests(limit = 200) {
  return getDb()
    .select({
      id: requests.id,
      runId: requests.runId,
      agentName: requests.agentName,
      createdAt: requests.createdAt,
      ragFindings: requests.ragFindings,
    })
    .from(requests)
    .where(isNotNull(requests.ragFindings))
    .orderBy(desc(requests.createdAt))
    .limit(limit);
}

/** Runs a query and turns a DB failure into a message for the page. */
export async function tryQuery<T>(fn: () => Promise<T>): Promise<{ data: T } | { error: string }> {
  try {
    return { data: await fn() };
  } catch (e) {
    console.error("[tokenlens] dashboard query failed:", describeError(e));
    return { error: "Could not read from the database. Check DATABASE_URL and that migrations have run." };
  }
}


