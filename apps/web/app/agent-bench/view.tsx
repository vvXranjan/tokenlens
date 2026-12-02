"use client";

import { useEffect, useState } from "react";
import { type AgentBenchReport, parseAgentBenchReport, resentShare } from "../../src/lib/agent-bench";
import { formatUsd } from "../../src/lib/format";

const n = (v: number) => v.toLocaleString("en-US");

export function AgentBenchView() {
  const [data, setData] = useState<AgentBenchReport | null | "loading">("loading");
  useEffect(() => {
    fetch("/results/agent-bench.json", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setData(parseAgentBenchReport(j)))
      .catch(() => setData(null));
  }, []);
  if (data === "loading") return <p className="note">Loading…</p>;
  if (!data) {
    return (
      <div className="empty">
        <p>No benchmark results yet. Run it against your TokenLens (see <code>bench/agents/README.md</code>):</p>
        <pre>python bench/agents/run_bench.py --tag b1{"\n"}npm run bench:report -w apps/web -- --tag b1</pre>
      </div>
    );
  }
  const g = data.guard;
  return (
    <>
      <p className="note">
        Batch <code>{data.tag}</code> · {data.model} · {data.runs} runs · generated {data.generatedAt.slice(0, 10)}
      </p>
      <div className="tiles">
        <div className="tile"><div className="label">Input that was resent instructions and tool definitions</div><div className="value">{resentShare(data)}%</div></div>
        <div className="tile"><div className="label">Output that was reasoning</div><div className="value">{data.breakdown.reasoningPercentOfOutput}%</div></div>
        <div className="tile"><div className="label">Runs that looped</div><div className="value">{g.runawayRuns} of {g.monitorRuns}</div></div>
        <div className="tile"><div className="label">Loops caught</div><div className="value">{g.caught} of {g.runawayRuns}</div></div>
        <div className="tile"><div className="label">False alarms</div><div className="value">{g.falseAlarms}</div></div>
      </div>

      <h2>Where the input tokens went</h2>
      <table>
        <thead><tr><th>Segment</th><th className="num">Tokens</th><th className="num">Share</th></tr></thead>
        <tbody>
          {data.breakdown.inputShare.map((s) => (
            <tr key={s.type}><td>{s.type}</td><td className="num">{n(s.tokens)}</td><td className="num">{s.percent}%</td></tr>
          ))}
        </tbody>
      </table>
      <p className="note">Per-segment counts are estimates (about 4 characters per token) scaled to the provider&apos;s real totals.</p>

      <h2>Watching vs enforcing</h2>
      <table>
        <thead>
          <tr><th>Tasks</th><th>Loop guard</th><th className="num">Runs</th><th className="num">Success</th><th className="num">Stopped</th><th className="num">Hit step limit</th><th className="num">Provider rejected</th><th className="num">Mean calls</th><th className="num">Mean tokens</th><th className="num">Cost</th></tr>
        </thead>
        <tbody>
          {data.groups.map((r) => (
            <tr key={`${r.kind}-${r.mode}`}>
              <td>{r.kind === "broken_tool" ? "Broken tool" : "Normal"}</td><td>{r.mode}</td><td className="num">{r.runs}</td>
              <td className="num">{r.successPercent}%</td><td className="num">{r.stoppedByTokenLens}</td><td className="num">{r.hitStepLimit}</td><td className="num">{r.providerRejected ?? 0}</td>
              <td className="num">{r.meanCalls}</td><td className="num">{n(r.meanTokens)}</td><td className="num">{formatUsd(r.totalCostMicroUsd)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2>Loop guard vs a fixed step cap (same watched runs)</h2>
      <table>
        <thead><tr><th>Rule</th><th className="num">Runs cut</th><th className="num">Successful runs killed</th><th className="num">Tokens saved</th></tr></thead>
        <tbody>
          <tr><td><strong>TokenLens loop guard</strong></td><td className="num">{g.caught + g.falseAlarms + g.flaggedOther}</td><td className="num">{g.falseAlarms}</td><td className="num">{n(g.savedTokens)} ({g.savedTokensPercent}%)</td></tr>
          {data.caps.map((c) => (
            <tr key={c.cap}><td>Stop at {c.cap} calls</td><td className="num">{c.runsCut}</td><td className="num">{c.successfulRunsKilled}</td><td className="num">{n(c.savedTokens)} ({c.savedTokensPercent}%)</td></tr>
          ))}
        </tbody>
      </table>
      <p className="note">
        {g.missed > 0 ? `The guard missed ${g.missed} runaway run(s). ` : ""}A false alarm is a run the guard flagged that went on to succeed; enforcing would have stopped it.
        Tokens saved count only runs that really looped.
      </p>
    </>
  );
}
