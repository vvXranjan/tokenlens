"use client";

import { useEffect, useState } from "react";

interface RagEvalResults {
  schema: 1;
  generatedAt: string;
  dataset: { file: string; questions: number; sha256: string };
  k: number;
  metrics: {
    recallAtK: number;
    precisionAtK: number;
    mrr: number;
    chunkUseRate: number;
    faithfulPassRate: number;
  };
  counts: { goldChunks: number; retrievedChunks: number; answerSentences: number };
}

const pct = (v: number) => `${Math.round(v * 100)}%`;

export function RagOfflineResults() {
  const [data, setData] = useState<RagEvalResults | null | "loading">("loading");
  useEffect(() => {
    fetch("/results/rag-eval.json", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setData(j && j.schema === 1 && j.metrics ? (j as RagEvalResults) : null))
      .catch(() => setData(null));
  }, []);
  if (data === "loading") return <p className="note">Loading…</p>;
  if (!data) {
    return (
      <div className="empty">
        <p>No offline results yet. Label your own questions (see <code>evals/rag/README.md</code>), then:</p>
        <pre>python evals/rag/evaluate.py --data evals/rag/your_set.jsonl</pre>
      </div>
    );
  }
  const m = data.metrics;
  return (
    <>
      <table>
        <tbody>
          <tr><td>Retrieval recall@{data.k}</td><td className="num">{pct(m.recallAtK)}</td><td className="note">gold chunks found in the top {data.k}</td></tr>
          <tr><td>Context precision@{data.k}</td><td className="num">{pct(m.precisionAtK)}</td><td className="note">retrieved chunks that were gold</td></tr>
          <tr><td>MRR</td><td className="num">{m.mrr.toFixed(2)}</td><td className="note">how high the first gold chunk ranks</td></tr>
          <tr><td>Chunks used by the answer</td><td className="num">{pct(m.chunkUseRate)}</td><td className="note">the rest were paid for and ignored</td></tr>
          <tr><td>Answer sentences supported (PASS)</td><td className="num">{pct(m.faithfulPassRate)}</td><td className="note">word-overlap check, not a judge</td></tr>
        </tbody>
      </table>
      <p className="note">
        {data.dataset.questions} questions from <code>{data.dataset.file}</code> (sha256 {data.dataset.sha256.slice(0, 12)}), generated {data.generatedAt}.
      </p>
    </>
  );
}
