/**
 * Guardrail decisions for one proxied call. Pure: the caller loads policy
 * and current spend, this decides. Order matters and is fixed: cheapest
 * and most certain checks first.
 */

export interface GuardrailPolicy {
  /** Max forwarded calls per run. */
  maxStepsPerRun: number | null;
  /** Spend cap for one run, micro-USD. */
  runBudgetMicroUsd: number | null;
  /** Spend cap for the agent in the current budget period, micro-USD. */
  agentBudgetMicroUsd: number | null;
  /** If set, only these tools may be offered to the model. */
  toolAllowlist: string[] | null;
  /** These tools may never be offered to the model. */
  toolDenylist: string[] | null;
  /** Run spend at which a human must approve before the run continues. */
  approvalThresholdMicroUsd: number | null;
}

export const EMPTY_POLICY: GuardrailPolicy = {
  maxStepsPerRun: null,
  runBudgetMicroUsd: null,
  agentBudgetMicroUsd: null,
  toolAllowlist: null,
  toolDenylist: null,
  approvalThresholdMicroUsd: null,
};

export interface GuardrailState {
  runSpentMicroUsd: number;
  agentSpentMicroUsd: number;
  /** Calls already forwarded in this run. */
  runSteps: number;
  approval: "none" | "pending" | "approved" | "denied";
  /** Tool names offered in this request's `tools`. */
  offeredTools: string[];
}

export type GuardrailCode =
  | "tool_denied"
  | "step_limit_exceeded"
  | "budget_exceeded"
  | "approval_required"
  | "approval_denied";

export type GuardrailDecision =
  | { allow: true }
  | {
      allow: false;
      code: GuardrailCode;
      message: string;
      detail: Record<string, unknown>;
    };

/**
 * Layers an agent's policy over the default ("*") policy: any field the
 * agent sets wins, unset fields fall back to the default.
 */
export function mergePolicies(
  base: Partial<GuardrailPolicy> | null,
  override: Partial<GuardrailPolicy> | null,
): GuardrailPolicy {
  const out = { ...EMPTY_POLICY };
  for (const layer of [base, override]) {
    if (!layer) continue;
    for (const key of Object.keys(EMPTY_POLICY) as (keyof GuardrailPolicy)[]) {
      const v = layer[key];
      if (v !== null && v !== undefined) (out as Record<string, unknown>)[key] = v;
    }
  }
  return out;
}

const usd = (micro: number) => `$${(micro / 1_000_000).toFixed(4)}`;

export function evaluateGuardrails(
  policy: GuardrailPolicy,
  state: GuardrailState,
): GuardrailDecision {
  const denied = state.offeredTools.filter(
    (t) =>
      (policy.toolDenylist?.includes(t) ?? false) ||
      (policy.toolAllowlist !== null && !policy.toolAllowlist.includes(t)),
  );
  if (denied.length > 0) {
    return {
      allow: false,
      code: "tool_denied",
      message: `These tools are not allowed for this agent: ${denied.join(", ")}. Remove them from 'tools'.`,
      detail: { deniedTools: denied },
    };
  }

  if (policy.maxStepsPerRun !== null && state.runSteps >= policy.maxStepsPerRun) {
    return {
      allow: false,
      code: "step_limit_exceeded",
      message: `This run has used all ${policy.maxStepsPerRun} allowed steps.`,
      detail: { steps: state.runSteps, limit: policy.maxStepsPerRun },
    };
  }

  if (policy.runBudgetMicroUsd !== null && state.runSpentMicroUsd >= policy.runBudgetMicroUsd) {
    return {
      allow: false,
      code: "budget_exceeded",
      message: `This run has spent ${usd(state.runSpentMicroUsd)} of its ${usd(policy.runBudgetMicroUsd)} budget.`,
      detail: { scope: "run", spentMicroUsd: state.runSpentMicroUsd, limitMicroUsd: policy.runBudgetMicroUsd },
    };
  }

  if (policy.agentBudgetMicroUsd !== null && state.agentSpentMicroUsd >= policy.agentBudgetMicroUsd) {
    return {
      allow: false,
      code: "budget_exceeded",
      message: `This agent has spent ${usd(state.agentSpentMicroUsd)} of its ${usd(policy.agentBudgetMicroUsd)} budget for the period.`,
      detail: { scope: "agent", spentMicroUsd: state.agentSpentMicroUsd, limitMicroUsd: policy.agentBudgetMicroUsd },
    };
  }

  if (state.approval === "denied") {
    return {
      allow: false,
      code: "approval_denied",
      message: "A reviewer denied this run. It will not continue.",
      detail: {},
    };
  }

  if (
    policy.approvalThresholdMicroUsd !== null &&
    state.runSpentMicroUsd >= policy.approvalThresholdMicroUsd &&
    state.approval !== "approved"
  ) {
    return {
      allow: false,
      code: "approval_required",
      message: `This run has spent ${usd(state.runSpentMicroUsd)}, above the ${usd(policy.approvalThresholdMicroUsd)} approval threshold. A reviewer must approve it in the TokenLens dashboard before it continues. Retry after approval.`,
      detail: {
        spentMicroUsd: state.runSpentMicroUsd,
        thresholdMicroUsd: policy.approvalThresholdMicroUsd,
        approval: state.approval,
      },
    };
  }

  return { allow: true };
}

/** Tool names offered in a request's `tools` (or legacy `functions`). */
export function offeredToolNames(body: Record<string, unknown>): string[] {
  const list = Array.isArray(body.tools) ? body.tools : Array.isArray(body.functions) ? body.functions : [];
  const names: string[] = [];
  for (const t of list) {
    if (typeof t !== "object" || t === null) continue;
    const rec = t as Record<string, unknown>;
    const fn = (rec.function ?? rec) as Record<string, unknown>;
    if (typeof fn.name === "string") names.push(fn.name);
  }
  return names;
}
