"use client";

import { useEffect, useState } from "react";
import { type InferenceResults, decisionGuide, parseInferenceResults } from "../../src/lib/inference-results";

const SCENARIO: Record<string, string> = {
  low_traffic_chat: "Low-traffic chat",
  high_throughput_batch: "High-throughput batch",
  memory_or_long_context: "Memory-limited / long context",
};
const n = (v: number | null | undefined, digits = 0) => (typeof v === "number" ? v.toLocaleString("en-US", { maximumFractionDigits: digits }) : "—");

export function InferenceResultsView() {
  const [data, setData] = useState<InferenceResults | null | "loading">("loading");
  useEffect(() => {
    fetch("/results/inference-lab.json", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setData(parseInferenceResults(j)))
      .catch(() => setData(null));
  }, []);
  if (data === "loading") return <p className="note">Loading…</p>;
  if (!data) {
    return (
      <div className="empty">
        <p>No benchmark results yet. They need a GPU run (see <code>inference-lab/README.md</code>):</p>
        <pre>python inference-lab/run_matrix.py --model &lt;model&gt; --awq-model &lt;awq-model&gt;</pre>
      </div>
    );
  }
  const guide = decisionGuide(data);
  return (
    <>
      <p className="note">
        GPU: {data.environment.gpu ?? "unknown"} · vLLM {data.environment.vllm ?? "unknown"} · {data.workload.requests} requests per level, up to{" "}
        {data.workload.maxTokens} output tokens · generated {data.generatedAt}
      </p>

      <h2>Decision guide</h2>
      <table>
        <thead>
          <tr><th>Scenario</th><th>Use</th><th>Measured on</th><th className="num">Value</th><th className="num">Baseline</th><th>Why</th></tr>
        </thead>
        <tbody>
          {guide.map((g) => (
            <tr key={g.scenario}>
              <td>{SCENARIO[g.scenario]}</td>
              <td><strong>{g.config ?? "—"}</strong></td>
              <td className="note">{g.metric}</td>
              <td className="num">{n(g.value, 1)}</td>
              <td className="num">{n(g.baselineValue, 1)}</td>
              <td className="note">{g.note}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2>All configurations</h2>
      <table>
        <thead>
          <tr>
            <th>Config</th>
            <th className="num">Concurrency</th>
            <th className="num">TTFT p50 / p95 (ms)</th>
            <th className="num">ITL p50 / p95 (ms)</th>
            <th className="num">Output tok/s</th>
            <th className="num">Errors</th>
            <th className="num">KV cache (tokens)</th>
            <th className="num">Accuracy</th>
          </tr>
        </thead>
        <tbody>
          {data.configs.flatMap((c) =>
            c.error || !c.load
              ? [
                  <tr key={c.name}>
                    <td>{c.name}</td>
                    <td colSpan={7} className="bad-text">{c.error ?? "no data"}</td>
                  </tr>,
                ]
              : c.load.map((l, i) => (
                  <tr key={`${c.name}-${l.concurrency}`}>
                    <td>{i === 0 ? c.name : ""}</td>
                    <td className="num">{l.concurrency}</td>
                    <td className="num">{n(l.ttftMsP50)} / {n(l.ttftMsP95)}</td>
                    <td className="num">{n(l.itlMsP50, 1)} / {n(l.itlMsP95, 1)}</td>
                    <td className="num">{n(l.outputTokensPerSec)}</td>
                    <td className="num">{l.errors}/{l.requests}</td>
                    <td className="num">{i === 0 ? n(c.kvCacheTokens) : ""}</td>
                    <td className="num">{i === 0 && c.quality ? `${c.quality.correct}/${c.quality.tasks}` : ""}</td>
                  </tr>
                )),
          )}
        </tbody>
      </table>
    </>
  );
}
