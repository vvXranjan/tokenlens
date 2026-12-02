// Analysis for bench/agents: pure functions over the runner's outcomes and
// TokenLens' own traces. No I/O here, so every number is unit-tested.

export interface BenchOutcome {
  run_id: string;
  task: string;
  kind: "normal" | "broken_tool";
  mode: "monitor" | "enforce";
  rep: number;
  model: string;
  /** provider_rejected: the provider refused the model's own tool call (e.g. Groq tool_use_failed). */
  ended: "answered" | "max_steps" | "stopped_by_tokenlens" | "provider_rejected" | "error";
  success: boolean;
}

/** One provider-bound call of a run, in order. Blocked calls are excluded. */
export interface BenchCall {
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  costMicroUsd: number;
  /** TokenLens flagged a loop on this call (monitor mode) or blocked the next one (enforce). */
  loopFlagged: boolean;
}

export interface BenchRun extends BenchOutcome {
  calls: BenchCall[];
}

export interface SegmentTotal {
  type: string;
  tokens: number;
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const tokensOf = (c: BenchCall) => c.inputTokens + c.outputTokens;
const pct = (a: number, b: number) => (b === 0 ? 0 : Math.round((1000 * a) / b) / 10);

export function tokenBreakdown(segments: SegmentTotal[], calls: BenchCall[]) {
  const totalSeg = sum(segments.map((s) => s.tokens));
  const output = sum(calls.map((c) => c.outputTokens));
  return {
    inputShare: segments
      .map((s) => ({ type: s.type, tokens: s.tokens, percent: pct(s.tokens, totalSeg) }))
      .sort((a, b) => b.tokens - a.tokens),
    reasoningPercentOfOutput: pct(sum(calls.map((c) => c.reasoningTokens)), output),
  };
}

export function groupSummary(runs: BenchRun[]) {
  const groups = new Map<string, BenchRun[]>();
  for (const r of runs) {
    const key = `${r.kind}|${r.mode}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return [...groups.entries()]
    .map(([key, rs]) => {
      const [kind = "", mode = ""] = key.split("|");
      return {
        kind,
        mode,
        runs: rs.length,
        successPercent: pct(rs.filter((r) => r.success).length, rs.length),
        stoppedByTokenLens: rs.filter((r) => r.ended === "stopped_by_tokenlens").length,
        hitStepLimit: rs.filter((r) => r.ended === "max_steps").length,
        providerRejected: rs.filter((r) => r.ended === "provider_rejected").length,
        meanCalls: Math.round((10 * sum(rs.map((r) => r.calls.length))) / rs.length) / 10,
        meanTokens: Math.round(sum(rs.map((r) => sum(r.calls.map(tokensOf)))) / rs.length),
        totalCostMicroUsd: sum(rs.map((r) => sum(r.calls.map((c) => c.costMicroUsd)))),
      };
    })
    .sort((a, b) => a.kind.localeCompare(b.kind) || b.mode.localeCompare(a.mode));
}

/**
 * Monitor runs ran to completion with the guard only watching, so for each
 * one we know exactly what enforcing would have cut: every call from the
 * first flagged one on. Same run, no sampling noise. Strict labels:
 * - caught: flagged, and the run did loop (ran to the agent's step limit)
 * - falseAlarm: flagged, and the run went on to succeed
 * - flaggedOther: flagged, and the run failed for another reason (no credit)
 * - missed: ran to the step limit without being flagged
 * Only tokens cut from caught runs count as saved; tokens cut from false
 * alarms are reported as the cost of killing good runs.
 */
export function loopGuardCounterfactual(runs: BenchRun[]) {
  const monitor = runs.filter((r) => r.mode === "monitor");
  let caught = 0;
  let falseAlarms = 0;
  let flaggedOther = 0;
  let missed = 0;
  let savedTokens = 0;
  let savedCost = 0;
  let tokensCutFromGoodRuns = 0;
  const totalTokens = sum(monitor.map((r) => sum(r.calls.map(tokensOf))));
  const totalCost = sum(monitor.map((r) => sum(r.calls.map((c) => c.costMicroUsd))));
  for (const r of monitor) {
    const looped = r.ended === "max_steps";
    const at = r.calls.findIndex((c) => c.loopFlagged);
    if (at === -1) {
      if (looped) missed++;
      continue;
    }
    const cut = r.calls.slice(at);
    if (looped) {
      caught++;
      savedTokens += sum(cut.map(tokensOf));
      savedCost += sum(cut.map((c) => c.costMicroUsd));
    } else if (r.success) {
      falseAlarms++;
      tokensCutFromGoodRuns += sum(cut.map(tokensOf));
    } else flaggedOther++;
  }
  return {
    monitorRuns: monitor.length,
    runawayRuns: monitor.filter((r) => r.ended === "max_steps").length,
    caught,
    falseAlarms,
    flaggedOther,
    missed,
    savedTokens,
    savedTokensPercent: pct(savedTokens, totalTokens),
    savedCostMicroUsd: savedCost,
    savedCostPercent: pct(savedCost, totalCost),
    tokensCutFromGoodRuns,
  };
}

/** The usual alternative: a fixed step cap. Same monitor runs, cut at N calls. */
export function stepCapBaseline(runs: BenchRun[], caps = [5, 8, 10, 15]) {
  const monitor = runs.filter((r) => r.mode === "monitor");
  const totalTokens = sum(monitor.map((r) => sum(r.calls.map(tokensOf))));
  return caps.map((cap) => {
    const over = monitor.filter((r) => r.calls.length > cap);
    const saved = sum(over.map((r) => sum(r.calls.slice(cap).map(tokensOf))));
    return {
      cap,
      runsCut: over.length,
      successfulRunsKilled: over.filter((r) => r.success).length,
      savedTokens: saved,
      savedTokensPercent: pct(saved, totalTokens),
    };
  });
}

export function renderMarkdown(report: {
  tag: string;
  model: string;
  breakdown: ReturnType<typeof tokenBreakdown>;
  groups: ReturnType<typeof groupSummary>;
  guard: ReturnType<typeof loopGuardCounterfactual>;
  caps: ReturnType<typeof stepCapBaseline>;
}): string {
  const usd = (micro: number) => `$${(micro / 1e6).toFixed(4)}`;
  const g = report.guard;
  return [
    `## Agent benchmark \`${report.tag}\` (smolagents ToolCallingAgent, ${report.model})`,
    "",
    "### Where the input tokens went (all calls)",
    "| Segment | Tokens | Share |",
    "|---|---:|---:|",
    ...report.breakdown.inputShare.map((s) => `| ${s.type} | ${s.tokens.toLocaleString("en-US")} | ${s.percent}% |`),
    "",
    `Reasoning was ${report.breakdown.reasoningPercentOfOutput}% of output tokens.`,
    "",
    "### Monitor vs enforce",
    "| Tasks | Mode | Runs | Success | Stopped by TokenLens | Hit step limit | Provider rejected tool call | Mean calls | Mean tokens | Cost |",
    "|---|---|---:|---:|---:|---:|---:|---:|---:|---:|",
    ...report.groups.map(
      (r) =>
        `| ${r.kind} | ${r.mode} | ${r.runs} | ${r.successPercent}% | ${r.stoppedByTokenLens} | ${r.hitStepLimit} | ${r.providerRejected} | ${r.meanCalls} | ${r.meanTokens.toLocaleString("en-US")} | ${usd(r.totalCostMicroUsd)} |`,
    ),
    "",
    "### Loop guard on the monitor runs (what enforcing would have cut)",
    `${g.runawayRuns} of ${g.monitorRuns} runs looped until the agent's step limit. The guard caught ${g.caught} of them and missed ${g.missed}. It also flagged ${g.falseAlarms} run(s) that went on to succeed (false alarms; enforcing would have killed them, cutting ${g.tokensCutFromGoodRuns.toLocaleString("en-US")} tokens of useful work) and ${g.flaggedOther} run(s) that failed for other reasons. Tokens saved on runaway runs: ${g.savedTokens.toLocaleString("en-US")} (${g.savedTokensPercent}%), ${usd(g.savedCostMicroUsd)}.`,
    "",
    "### Compared with a fixed step cap (same runs)",
    "| Step cap | Runs cut | Successful runs killed | Tokens saved |",
    "|---:|---:|---:|---:|",
    ...report.caps.map((c) => `| ${c.cap} | ${c.runsCut} | ${c.successfulRunsKilled} | ${c.savedTokens.toLocaleString("en-US")} (${c.savedTokensPercent}%) |`),
    "",
  ].join("\n");
}

export interface AgentBenchReport {
  schema: 1;
  tag: string;
  model: string;
  generatedAt: string;
  runs: number;
  breakdown: ReturnType<typeof tokenBreakdown>;
  groups: ReturnType<typeof groupSummary>;
  guard: ReturnType<typeof loopGuardCounterfactual>;
  caps: ReturnType<typeof stepCapBaseline>;
}

/** Validates results/agent-bench.json; null if missing or malformed. */
export function parseAgentBenchReport(v: unknown): AgentBenchReport | null {
  if (!v || typeof v !== "object") return null;
  const r = v as Partial<AgentBenchReport>;
  const ok =
    r.schema === 1 &&
    typeof r.tag === "string" &&
    typeof r.model === "string" &&
    typeof r.runs === "number" &&
    Array.isArray(r.breakdown?.inputShare) &&
    Array.isArray(r.groups) &&
    typeof r.guard?.monitorRuns === "number" &&
    Array.isArray(r.caps);
  return ok ? (r as AgentBenchReport) : null;
}

/** Share of input tokens that were tool definitions plus the system prompt (resent every call). */
export function resentShare(report: AgentBenchReport): number {
  return Math.round(
    10 * report.breakdown.inputShare.filter((s) => s.type === "tool_schema" || s.type === "system").reduce((a, s) => a + s.percent, 0),
  ) / 10;
}
