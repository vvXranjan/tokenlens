"use server";

import { and, eq, sql } from "drizzle-orm";
import { redirect } from "next/navigation";
import { getDb } from "../../src/db/client";
import { budgets, guardrailPolicies } from "../../src/db/schema";
import { clearGuardrailCache } from "../../src/guardrails/load";
import { FormError, parseAgentName, parsePeriod, parsePolicyForm, parseUsd } from "../../src/lib/forms";
import { requireDashboardAuth } from "../../src/lib/require-auth";

function back(error?: string): never {
  redirect(error ? `/guardrails?error=${encodeURIComponent(error)}` : "/guardrails?saved=1");
}

async function guarded(fn: () => Promise<void>): Promise<never> {
  await requireDashboardAuth();
  try {
    await fn();
  } catch (e) {
    if (e instanceof FormError) back(e.message);
    throw e;
  }
  clearGuardrailCache();
  back();
}

export async function savePolicy(form: FormData) {
  await guarded(async () => {
    const p = parsePolicyForm((k) => form.get(k));
    const values = { ...p, updatedAt: new Date() };
    await getDb()
      .insert(guardrailPolicies)
      .values(values)
      .onConflictDoUpdate({ target: guardrailPolicies.agentName, set: values });
  });
}

export async function deletePolicy(form: FormData) {
  await guarded(async () => {
    await getDb().delete(guardrailPolicies).where(eq(guardrailPolicies.agentName, parseAgentName(form.get("agentName"))));
  });
}

export async function saveAgentBudget(form: FormData) {
  await guarded(async () => {
    const agentName = parseAgentName(form.get("agentName"));
    if (agentName === "*") throw new FormError("Agent budgets need a real agent name, not '*'");
    const limitMicroUsd = parseUsd(form.get("limit"), "Budget");
    if (limitMicroUsd === null) throw new FormError("Budget: enter an amount");
    const period = parsePeriod(form.get("period"));
    await getDb()
      .insert(budgets)
      .values({ scope: "agent", agentName, limitMicroUsd, period })
      .onConflictDoUpdate({
        target: budgets.agentName,
        targetWhere: sql`${budgets.scope} = 'agent'`,
        set: { limitMicroUsd, period, updatedAt: new Date() },
      });
  });
}

export async function deleteAgentBudget(form: FormData) {
  await guarded(async () => {
    const agentName = parseAgentName(form.get("agentName"));
    await getDb().delete(budgets).where(and(eq(budgets.scope, "agent"), eq(budgets.agentName, agentName)));
  });
}
