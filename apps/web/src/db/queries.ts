import { asc, count, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { getDb } from "./client";
import { incidents, requests, runs, tokenSegments } from "./schema";

const costSum = sql<number>`coalesce(sum(${requests.costMicroUsd}), 0)::bigint`.mapWith(Number);
const inputSum = sql<number>`coalesce(sum(${requests.providerInputTokens}), 0)::bigint`.mapWith(Number);
const cachedSum = sql<number>`coalesce(sum(${requests.providerCachedInputTokens}), 0)::bigint`.mapWith(Number);
const outputSum = sql<number>`coalesce(sum(${requests.providerOutputTokens}), 0)::bigint`.mapWith(Number);
const unpricedCount = sql<number>`count(*) filter (where not ${requests.priced})`.mapWith(Number);

export async function overviewTotals() {
  const db = getDb();
  const [req] = await db
    .select({ requests: count(), cost: costSum, inputTokens: inputSum, cachedInputTokens: cachedSum, outputTokens: outputSum, unpriced: unpricedCount })
    .from(requests);
  const [run] = await db.select({ runs: count() }).from(runs);
  const [inc] = await db
    .select({
      incidents: count(),
      loopIncidents: sql<number>`count(*) filter (where ${incidents.type} = 'loop_detected')`.mapWith(Number),
    })
    .from(incidents);
  return { ...req!, runs: run!.runs, incidents: inc!.incidents, loopIncidents: inc!.loopIncidents };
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
  const [run] = await db.select().from(runs).where(eq(runs.id, runId));
  if (!run) return null;
  const reqs = await db
    .select()
    .from(requests)
    .where(eq(requests.runId, runId))
    .orderBy(asc(requests.createdAt));
  const segs =
    reqs.length === 0
      ? []
      : await db
          .select()
          .from(tokenSegments)
          .where(inArray(tokenSegments.requestId, reqs.map((r) => r.id)))
          .orderBy(asc(tokenSegments.position));
  const runIncidents = await db
    .select()
    .from(incidents)
    .where(eq(incidents.runId, runId))
    .orderBy(desc(incidents.createdAt));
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
    console.error("[tokenlens] dashboard query failed:", e instanceof Error ? e.message : e);
    return { error: "Could not read from the database. Check DATABASE_URL and that migrations have run." };
  }
}


