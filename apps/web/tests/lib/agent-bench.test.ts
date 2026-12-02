import { describe, expect, it } from "vitest";
import { type BenchCall, type BenchRun, groupSummary, loopGuardCounterfactual, parseAgentBenchReport, renderMarkdown, resentShare, stepCapBaseline, tokenBreakdown } from "../../src/lib/agent-bench";

const call = (tokens: number, flagged = false): BenchCall => ({ inputTokens: tokens - 10, outputTokens: 10, reasoningTokens: 6, costMicroUsd: tokens, loopFlagged: flagged });
const run = (over: Partial<BenchRun>, calls: BenchCall[]): BenchRun => ({
  run_id: "r", task: "t", kind: "normal", mode: "monitor", rep: 1, model: "m", ended: "answered", success: true, ...over, calls,
});

const runs: BenchRun[] = [
  // a runaway the guard catches at call 3 of 6
  run({ kind: "broken_tool", ended: "max_steps", success: false }, [call(100), call(100), call(100, true), call(100), call(100), call(100)]),
  // a runaway the guard misses
  run({ kind: "broken_tool", ended: "max_steps", success: false }, [call(50), call(50), call(50), call(50), call(50), call(50)]),
  // a run that was flagged but recovered: a false alarm
  run({ ended: "answered", success: true }, [call(10), call(10, true), call(10)]),
  // a clean run
  run({}, [call(20), call(20)]),
  // enforce runs are ignored by the counterfactual and caps
  run({ mode: "enforce", ended: "stopped_by_tokenlens", success: false, kind: "broken_tool" }, [call(100), call(100)]),
];

describe("agent benchmark analysis", () => {
  it("counts what enforcing would have cut from each monitor run", () => {
    const g = loopGuardCounterfactual(runs);
    expect(g).toMatchObject({ monitorRuns: 4, runawayRuns: 2, caught: 1, falseAlarms: 1, flaggedOther: 0, missed: 1, savedTokens: 400, tokensCutFromGoodRuns: 20 });
    expect(g.savedTokensPercent).toBe(41.2); // only the runaway run's 400 of 970 tokens count as saved
  });

  it("gives no credit for flagging a run that failed for another reason", () => {
    const g = loopGuardCounterfactual([
      run({ ended: "provider_rejected", success: false }, [call(10), call(10, true), call(10)]),
    ]);
    expect(g).toMatchObject({ caught: 0, falseAlarms: 0, flaggedOther: 1, savedTokens: 0 });
  });

  it("applies a fixed step cap to the same runs", () => {
    const [cap2, cap5] = stepCapBaseline(runs, [2, 5]);
    expect(cap2).toMatchObject({ cap: 2, runsCut: 3, successfulRunsKilled: 1, savedTokens: 400 + 200 + 10 });
    expect(cap5).toMatchObject({ cap: 5, runsCut: 2, successfulRunsKilled: 0, savedTokens: 150 });
  });

  it("summarises each task kind and mode", () => {
    const g = groupSummary(runs);
    const enforce = g.find((x) => x.mode === "enforce")!;
    expect(enforce).toMatchObject({ kind: "broken_tool", runs: 1, stoppedByTokenLens: 1, meanCalls: 2, meanTokens: 200 });
    expect(g.find((x) => x.kind === "normal")).toMatchObject({ runs: 2, successPercent: 100, meanCalls: 2.5 });
  });

  it("shares input tokens by segment and reports reasoning share", () => {
    const b = tokenBreakdown([{ type: "history", tokens: 30 }, { type: "tool_schema", tokens: 70 }], [call(20), call(20)]);
    expect(b.inputShare[0]).toEqual({ type: "tool_schema", tokens: 70, percent: 70 });
    expect(b.reasoningPercentOfOutput).toBe(60);
  });

  it("renders a markdown report", () => {
    const md = renderMarkdown({
      tag: "t1", model: "m",
      breakdown: tokenBreakdown([{ type: "tool_schema", tokens: 1 }], [call(20)]),
      groups: groupSummary(runs), guard: loopGuardCounterfactual(runs), caps: stepCapBaseline(runs),
    });
    expect(md).toContain("| tool_schema | 1 | 100% |");
    expect(md).toContain("false alarms");
  });

  it("validates the results file and computes the resent share", () => {
    const report = {
      schema: 1, tag: "t", model: "m", generatedAt: "now", runs: 5,
      breakdown: tokenBreakdown([{ type: "system", tokens: 40 }, { type: "tool_schema", tokens: 30 }, { type: "history", tokens: 30 }], [call(20)]),
      groups: groupSummary(runs), guard: loopGuardCounterfactual(runs), caps: stepCapBaseline(runs),
    };
    const parsed = parseAgentBenchReport(JSON.parse(JSON.stringify(report)))!;
    expect(resentShare(parsed)).toBe(70);
    expect(parseAgentBenchReport({ ...report, schema: 2 })).toBeNull();
    expect(parseAgentBenchReport(null)).toBeNull();
  });
});
