import {
  type GuardrailDecision,
  type GuardrailPolicy,
  evaluateGuardrails,
  mergePolicies,
} from "@tokenlens/core";
import { and, eq, gte, inArray, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { approvals, budgets, guardrailPolicies, requests, runs } from "../db/schema";
import { periodStart } from "./period";

export interface GuardrailInput {
  agentName: string;
  externalRunId: string | null;
  offeredTools: string[];
}

/** What the proxy needs back: the decision plus facts for the trace. */
export type GuardrailResult = GuardrailDecision & { approvalState: "none" | "pending" | "approved" | "denied" };

interface Config {
  policy: GuardrailPolicy;
  agentBudget: { limitMicroUsd: number; period: "total" | "daily" | "monthly" } | null;
}

// Policies change rarely; a short per-instance cache keeps them off the
// hot path. Edits in the dashboard take effect within CONFIG_TTL_MS.
const CONFIG_TTL_MS = 30_000;
const configCache = new Map<string, { at: number; config: Config }>();

export function clearGuardrailCache(): void {
  configCache.clear();
}

async function loadConfig(agentName: string, now: number): Promise<Config> {
  const hit = configCache.get(agentName);
  if (hit && now - hit.at < CONFIG_TTL_MS) return hit.config;
  const db = getDb();
  const [rows, budgetRows] = await Promise.all([
    db.select().from(guardrailPolicies).where(inArray(guardrailPolicies.agentName, ["*", agentName])),
    db
      .select({ limitMicroUsd: budgets.limitMicroUsd, period: budgets.period })
      .from(budgets)
      .where(and(eq(budgets.scope, "agent"), eq(budgets.agentName, agentName))),
  ]);
  const config: Config = {
    policy: mergePolicies(
      rows.find((r) => r.agentName === "*") ?? null,
      agentName === "*" ? null : (rows.find((r) => r.agentName === agentName) ?? null),
    ),
    agentBudget: budgetRows[0] ?? null,
  };
  configCache.set(agentName, { at: now, config });
  return config;
}

async function loadRunState(externalRunId: string) {
  const db = getDb();
  const [row] = await db
    .select({
      spent: sql<number>`coalesce((select sum(${requests.costMicroUsd}) from ${requests} where ${requests.runId} = ${runs.id}), 0)`.mapWith(Number),
      steps: sql<number>`(select count(*) from ${requests} where ${requests.runId} = ${runs.id} and ${requests.status} in ('ok', 'error'))`.mapWith(Number),
      approval: sql<string | null>`(select ${approvals.status} from ${approvals} where ${approvals.runId} = ${runs.id})`,
      runBudget: sql<number | null>`(select ${budgets.limitMicroUsd} from ${budgets} where ${budgets.scope} = 'run' and ${budgets.runId} = ${runs.id})`,
    })
    .from(runs)
    .where(eq(runs.externalRunId, externalRunId));
  return row ?? null;
}

async function loadAgentSpend(agentName: string, since: Date | null): Promise<number> {
  const [row] = await getDb()
    .select({ spent: sql<number>`coalesce(sum(${requests.costMicroUsd}), 0)`.mapWith(Number) })
    .from(requests)
    .where(since ? and(eq(requests.agentName, agentName), gte(requests.createdAt, since)) : eq(requests.agentName, agentName));
  return row?.spent ?? 0;
}

/**
 * Loads policy and current spend from Postgres and decides. Spend counts
 * only calls already recorded, so a run can overshoot its cap by at most
 * the one call in flight. Unpriced calls count as $0.
 */
export async function checkGuardrails(input: GuardrailInput, now = new Date()): Promise<GuardrailResult> {
  const config = await loadConfig(input.agentName, now.getTime());
  const { policy } = config;
  // Run state is always loaded when there is a run id: a run-specific
  // budget or a denied approval can apply even with an empty policy.
  const [run, agentSpent] = await Promise.all([
    input.externalRunId ? loadRunState(input.externalRunId) : Promise.resolve(null),
    config.agentBudget ? loadAgentSpend(input.agentName, periodStart(config.agentBudget.period, now)) : Promise.resolve(0),
  ]);

  const approvalState = (run?.approval ?? "none") as GuardrailResult["approvalState"];
  const decision = evaluateGuardrails(
    {
      ...policy,
      runBudgetMicroUsd: run?.runBudget ?? policy.runBudgetMicroUsd,
      agentBudgetMicroUsd: config.agentBudget?.limitMicroUsd ?? null,
    },
    {
      runSpentMicroUsd: run?.spent ?? 0,
      agentSpentMicroUsd: agentSpent,
      runSteps: run?.steps ?? 0,
      approval: approvalState,
      offeredTools: input.offeredTools,
    },
  );
  return { ...decision, approvalState };
}
