import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { approvals, budgets, guardrailPolicies, runs } from "../../src/db/schema";
import { checkGuardrails, clearGuardrailCache } from "../../src/guardrails/load";
import { overviewTotals, recentRuns, runDetail, costByAgent, recentIncidents, dailyUsage } from "../../src/db/queries";
import { type TraceRecord, writeTrace } from "../../src/proxy/trace";
import { setDbForTesting } from "../../src/db/client";
import { freshDb } from "./pglite";
import { eq } from "drizzle-orm";

let db: Awaited<ReturnType<typeof freshDb>>["db"];

beforeEach(async () => {
  ({ db } = await freshDb());
  clearGuardrailCache();
});
afterAll(() => setDbForTesting(undefined));

const trace = (p: Partial<TraceRecord> = {}): TraceRecord => ({
  externalRunId: "run-1",
  agentName: "agent-a",
  stepId: null,
  provider: "openai",
  model: "m",
  status: "ok",
  httpStatus: 200,
  errorMessage: null,
  promptHash: "h",
  usage: { prompt_tokens: 100, completion_tokens: 10, prompt_tokens_details: { cached_tokens: 40 } },
  costMicroUsd: 1000,
  priced: true,
  latencyMs: 50,
  timeToFirstTokenMs: 20,
  toolCalls: [{ toolName: "search", normalizedArgsHash: "a1" }],
  segments: [{ type: "system", position: 0, estimatedTokenCount: 30, contentHash: "s" }],
  ...p,
});
const check = (p: { agentName?: string; externalRunId?: string | null; offeredTools?: string[] } = {}) =>
  checkGuardrails({ agentName: "agent-a", externalRunId: "run-1", offeredTools: [], ...p });

describe("writeTrace against real Postgres", () => {
  it("upserts one run per X-Run-Id and stores request, segments and tool calls", async () => {
    await writeTrace(trace());
    await writeTrace(trace({ toolCalls: [] }));
    const allRuns = await db.select().from(runs);
    expect(allRuns).toHaveLength(1);
    const detail = (await runDetail(allRuns[0]!.id))!;
    expect(detail.requests).toHaveLength(2);
    expect(detail.requests[0]).toMatchObject({ providerInputTokens: 100, providerCachedInputTokens: 40, costMicroUsd: 1000, priced: true });
    expect(detail.segments).toHaveLength(2);
  });

  it("creates a new run per request when there is no run id", async () => {
    await writeTrace(trace({ externalRunId: null }));
    await writeTrace(trace({ externalRunId: null }));
    expect(await db.select().from(runs)).toHaveLength(2);
  });

  it("records incidents, stops runs and opens a single approval", async () => {
    await writeTrace(
      trace({
        status: "blocked_loop",
        incident: { type: "loop_detected", detail: { score: 1 } },
        stopRun: "stopped_loop",
        requestApproval: { spentMicroUsd: 5, thresholdMicroUsd: 4 },
      }),
    );
    await writeTrace(trace({ status: "blocked_approval", requestApproval: { spentMicroUsd: 6, thresholdMicroUsd: 4 } }));
    const [run] = await db.select().from(runs);
    expect(run!.status).toBe("stopped_loop");
    expect(await db.select().from(approvals)).toHaveLength(1);
    expect((await recentIncidents())[0]).toMatchObject({ type: "loop_detected", externalRunId: "run-1" });
  });
});

describe("checkGuardrails against real Postgres", () => {
  it("counts forwarded steps (not blocked calls) toward the step limit", async () => {
    await db.insert(guardrailPolicies).values({ agentName: "agent-a", maxStepsPerRun: 3 });
    await writeTrace(trace());
    await writeTrace(trace({ status: "error", httpStatus: 500 }));
    await writeTrace(trace({ status: "blocked_tool_denied", httpStatus: 403 }));
    expect((await check()).allow).toBe(true);
    await writeTrace(trace());
    expect(await check()).toMatchObject({ allow: false, code: "step_limit_exceeded", detail: { steps: 3, limit: 3 } });
  });

  it("applies the '*' default and lets an agent override it", async () => {
    await db.insert(guardrailPolicies).values([
      { agentName: "*", maxStepsPerRun: 1, toolDenylist: ["shell"] },
      { agentName: "agent-a", maxStepsPerRun: 5 },
    ]);
    await writeTrace(trace());
    expect((await check()).allow).toBe(true);
    expect(await check({ offeredTools: ["shell"] })).toMatchObject({ code: "tool_denied" });
    expect(await check({ agentName: "agent-b", externalRunId: "run-2" })).toMatchObject({ allow: true });
  });

  it("blocks at the run budget using recorded spend", async () => {
    await db.insert(guardrailPolicies).values({ agentName: "*", runBudgetMicroUsd: 2500 });
    await writeTrace(trace());
    await writeTrace(trace());
    expect((await check()).allow).toBe(true);
    await writeTrace(trace());
    expect(await check()).toMatchObject({ code: "budget_exceeded", detail: { scope: "run", spentMicroUsd: 3000 } });
  });

  it("uses a run-specific budget over the policy", async () => {
    await db.insert(guardrailPolicies).values({ agentName: "*", runBudgetMicroUsd: 1_000_000 });
    await writeTrace(trace());
    const [run] = await db.select().from(runs);
    await db.insert(budgets).values({ scope: "run", runId: run!.id, limitMicroUsd: 500 });
    expect(await check()).toMatchObject({ code: "budget_exceeded", detail: { limitMicroUsd: 500 } });
  });

  it("enforces an agent budget for the current UTC day only", async () => {
    await db.insert(budgets).values({ scope: "agent", agentName: "agent-a", limitMicroUsd: 1500, period: "daily" });
    await writeTrace(trace({ externalRunId: "x" }));
    expect((await check({ externalRunId: "y" })).allow).toBe(true);
    await writeTrace(trace({ externalRunId: "z" }));
    expect(await check({ externalRunId: "y" })).toMatchObject({ code: "budget_exceeded", detail: { scope: "agent" } });
    const tomorrow = new Date(Date.now() + 86_400_000);
    clearGuardrailCache();
    expect((await checkGuardrails({ agentName: "agent-a", externalRunId: "y", offeredTools: [] }, tomorrow)).allow).toBe(true);
  });

  it("gates on approval above the threshold, then follows the decision", async () => {
    await db.insert(guardrailPolicies).values({ agentName: "*", approvalThresholdMicroUsd: 1000 });
    await writeTrace(trace());
    expect(await check()).toMatchObject({ code: "approval_required", approvalState: "none" });
    await writeTrace(trace({ status: "blocked_approval", costMicroUsd: 0, requestApproval: { spentMicroUsd: 1000, thresholdMicroUsd: 1000 } }));
    expect(await check()).toMatchObject({ code: "approval_required", approvalState: "pending" });
    await db.update(approvals).set({ status: "approved" });
    expect(await check()).toMatchObject({ allow: true, approvalState: "approved" });
    await db.update(approvals).set({ status: "denied" });
    expect(await check()).toMatchObject({ code: "approval_denied" });
  });
});

describe("dashboard queries against real Postgres", () => {
  it("aggregates totals, agents and runs", async () => {
    await writeTrace(trace());
    await writeTrace(trace({ agentName: "agent-b", externalRunId: "run-2", priced: false, costMicroUsd: 0 }));
    const totals = await overviewTotals();
    expect(totals).toMatchObject({ requests: 2, runs: 2, cost: 1000, inputTokens: 200, cachedInputTokens: 80, unpriced: 1 });
    const agents = await costByAgent();
    expect(agents.map((a) => [a.agentName, a.cost])).toEqual([
      ["agent-a", 1000],
      ["agent-b", 0],
    ]);
    const recent = await recentRuns();
    const r1 = recent.find((r) => r.externalRunId === "run-1")!;
    expect(r1).toMatchObject({ requests: 1, cost: 1000, inputTokens: 100 });
    const run = await db.select().from(runs).where(eq(runs.externalRunId, "run-2"));
    expect((await runDetail(run[0]!.id))!.requests).toHaveLength(1);
  });

  it("counts loop incidents separately from guardrail blocks", async () => {
    await writeTrace(trace({ incident: { type: "loop_detected", detail: {} } }));
    await writeTrace(trace({ incident: { type: "tool_denied", detail: { deniedTools: ["shell"] } } }));
    expect(await overviewTotals()).toMatchObject({ incidents: 2, loopIncidents: 1, guardrailBlocks: 1 });
  });

  it("does not count a flagged secret as a guardrail block", async () => {
    await writeTrace(trace({ incident: { type: "secret_detected", detail: {} } }));
    await writeTrace(trace({ incident: { type: "approval_required", detail: {} } }));
    expect(await overviewTotals()).toMatchObject({ guardrailBlocks: 1, secretsFlagged: 1 });
  });

  it("counts rate-limited (429) responses separately", async () => {
    await writeTrace(trace());
    await writeTrace(trace({ status: "error", httpStatus: 429, priced: false, costMicroUsd: 0, usage: undefined }));
    expect(await overviewTotals()).toMatchObject({ requests: 2, rateLimited: 1 });
  });

  it("stores several incidents on one call and the RAG findings", async () => {
    await writeTrace(
      trace({
        incident: { type: "loop_detected", detail: {} },
        extraIncidents: [{ type: "secret_detected", detail: { findings: [{ kind: "jwt", where: "user", count: 1 }] } }],
        ragFindings: { version: 1, usedChunks: 1 },
      }),
    );
    const types = (await recentIncidents()).map((i) => i.type).sort();
    expect(types).toEqual(["loop_detected", "secret_detected"]);
    const [run] = await db.select().from(runs);
    expect((await runDetail(run!.id))!.requests[0]!.ragFindings).toEqual({ version: 1, usedChunks: 1 });
  });

  it("groups usage by UTC day", async () => {
    await writeTrace(trace());
    await writeTrace(trace());
    const days = await dailyUsage(14);
    expect(days).toHaveLength(1);
    expect(days[0]).toMatchObject({ requests: 2, inputTokens: 200, cachedInputTokens: 80, cost: 2000 });
    expect(days[0]!.day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("returns only this run's segments", async () => {
    await writeTrace(trace());
    await writeTrace(trace({ externalRunId: "other" }));
    const [run] = await db.select().from(runs).where(eq(runs.externalRunId, "run-1"));
    const d = (await runDetail(run!.id))!;
    expect(d.segments).toHaveLength(1);
    expect(d.segments[0]!.requestId).toBe(d.requests[0]!.id);
  });

  it("counts only successful calls as unpriced and sums reasoning tokens", async () => {
    await writeTrace(trace({ priced: false, costMicroUsd: 0 }));
    await writeTrace(trace({ status: "error", httpStatus: 401, priced: false, costMicroUsd: 0, usage: undefined }));
    await writeTrace(
      trace({ usage: { prompt_tokens: 78, completion_tokens: 186, completion_tokens_details: { reasoning_tokens: 170 } } }),
    );
    const t = await overviewTotals();
    expect(t.unpriced).toBe(1);
    expect(t.reasoningTokens).toBe(170);
    // Only the call that reported reasoning counts toward the share's denominator.
    expect(t.outputWithReasoning).toBe(186);
  });
});

