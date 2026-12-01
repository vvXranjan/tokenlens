import { describe, expect, it } from "vitest";
import {
  EMPTY_POLICY,
  type GuardrailState,
  evaluateGuardrails,
  mergePolicies,
  offeredToolNames,
} from "../src/guardrails";

const state = (s: Partial<GuardrailState> = {}): GuardrailState => ({
  runSpentMicroUsd: 0,
  agentSpentMicroUsd: 0,
  runSteps: 0,
  approval: "none",
  offeredTools: [],
  ...s,
});
const policy = (p: Partial<typeof EMPTY_POLICY>) => ({ ...EMPTY_POLICY, ...p });

describe("evaluateGuardrails", () => {
  it("allows everything with an empty policy", () => {
    expect(evaluateGuardrails(EMPTY_POLICY, state({ runSpentMicroUsd: 9e9, runSteps: 1e6, offeredTools: ["rm"] }))).toEqual({ allow: true });
  });

  it("blocks denylisted tools and tools outside an allowlist", () => {
    const d = evaluateGuardrails(policy({ toolDenylist: ["shell"] }), state({ offeredTools: ["search", "shell"] }));
    expect(d).toMatchObject({ allow: false, code: "tool_denied", detail: { deniedTools: ["shell"] } });
    const a = evaluateGuardrails(policy({ toolAllowlist: ["search"] }), state({ offeredTools: ["search", "deploy"] }));
    expect(a).toMatchObject({ code: "tool_denied", detail: { deniedTools: ["deploy"] } });
    expect(evaluateGuardrails(policy({ toolAllowlist: ["search"] }), state({ offeredTools: ["search"] })).allow).toBe(true);
  });

  it("blocks when the step limit is used up", () => {
    expect(evaluateGuardrails(policy({ maxStepsPerRun: 5 }), state({ runSteps: 4 })).allow).toBe(true);
    expect(evaluateGuardrails(policy({ maxStepsPerRun: 5 }), state({ runSteps: 5 }))).toMatchObject({ code: "step_limit_exceeded" });
  });

  it("blocks at the run budget, then at the agent budget", () => {
    const p = policy({ runBudgetMicroUsd: 1000, agentBudgetMicroUsd: 5000 });
    expect(evaluateGuardrails(p, state({ runSpentMicroUsd: 999 })).allow).toBe(true);
    expect(evaluateGuardrails(p, state({ runSpentMicroUsd: 1000 }))).toMatchObject({ code: "budget_exceeded", detail: { scope: "run" } });
    expect(evaluateGuardrails(p, state({ agentSpentMicroUsd: 5000 }))).toMatchObject({ code: "budget_exceeded", detail: { scope: "agent" } });
  });

  it("requires approval above the threshold until a human approves", () => {
    const p = policy({ approvalThresholdMicroUsd: 500 });
    expect(evaluateGuardrails(p, state({ runSpentMicroUsd: 400 })).allow).toBe(true);
    expect(evaluateGuardrails(p, state({ runSpentMicroUsd: 500 }))).toMatchObject({ code: "approval_required" });
    expect(evaluateGuardrails(p, state({ runSpentMicroUsd: 500, approval: "pending" }))).toMatchObject({ code: "approval_required" });
    expect(evaluateGuardrails(p, state({ runSpentMicroUsd: 500, approval: "approved" })).allow).toBe(true);
  });

  it("keeps a denied run stopped", () => {
    expect(evaluateGuardrails(EMPTY_POLICY, state({ approval: "denied" }))).toMatchObject({ code: "approval_denied" });
  });

  it("still enforces the hard budget after approval", () => {
    const p = policy({ approvalThresholdMicroUsd: 500, runBudgetMicroUsd: 2000 });
    expect(evaluateGuardrails(p, state({ runSpentMicroUsd: 2000, approval: "approved" }))).toMatchObject({ code: "budget_exceeded" });
  });

  it("checks tools before spend, so the cheapest certain check wins", () => {
    const p = policy({ toolDenylist: ["x"], runBudgetMicroUsd: 1 });
    expect(evaluateGuardrails(p, state({ offeredTools: ["x"], runSpentMicroUsd: 10 }))).toMatchObject({ code: "tool_denied" });
  });
});

describe("mergePolicies", () => {
  it("lets agent fields override the default and keeps the rest", () => {
    const merged = mergePolicies({ maxStepsPerRun: 50, runBudgetMicroUsd: 1000 }, { runBudgetMicroUsd: 3000, toolDenylist: ["shell"] });
    expect(merged).toEqual({ ...EMPTY_POLICY, maxStepsPerRun: 50, runBudgetMicroUsd: 3000, toolDenylist: ["shell"] });
  });

  it("handles missing layers", () => {
    expect(mergePolicies(null, null)).toEqual(EMPTY_POLICY);
  });
});

describe("offeredToolNames", () => {
  it("reads tools and legacy functions", () => {
    expect(offeredToolNames({ tools: [{ type: "function", function: { name: "a" } }, { bad: 1 }] })).toEqual(["a"]);
    expect(offeredToolNames({ functions: [{ name: "b" }] })).toEqual(["b"]);
    expect(offeredToolNames({})).toEqual([]);
  });
});
