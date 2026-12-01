"use client";

import { useEffect, useState } from "react";
import { type SweepResults, parseSweepResults, rowAt } from "../../src/lib/sweep-results";

const W = 640;
const H = 300;
const M = { top: 16, right: 132, bottom: 40, left: 48 };
const IW = W - M.left - M.right;
const IH = H - M.top - M.bottom;
const pct = (v: number) => `${Math.round(v * 100)}%`;

export function TradeoffLab() {
  const [state, setState] = useState<{ status: "loading" } | { status: "missing" } | { status: "ok"; data: SweepResults }>({
    status: "loading",
  });
  const [threshold, setThreshold] = useState<number | null>(null);

  useEffect(() => {
    fetch("/results/semantic-cache-sweep.json", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        const data = parseSweepResults(json);
        setState(data ? { status: "ok", data } : { status: "missing" });
        if (data) setThreshold(data.recommended?.threshold ?? 0.9);
      })
      .catch(() => setState({ status: "missing" }));
  }, []);

  if (state.status === "loading") return <p className="note">Loading results…</p>;
  if (state.status === "missing") {
    return (
      <div className="empty">
        <p>No sweep results yet. Run the experiment, then restart the dev server (or rebuild):</p>
        <pre>
          {`pip install -r evals/semantic_cache/requirements.txt
python evals/semantic_cache/sweep.py`}
        </pre>
      </div>
    );
  }

  return <TradeoffView data={state.data} threshold={threshold} onThreshold={setThreshold} />;
}

/** Pure view: renders a results file at a threshold. */
export function TradeoffView({
  data,
  threshold,
  onThreshold,
}: {
  data: SweepResults;
  threshold: number | null;
  onThreshold: (t: number) => void;
}) {
  const rows = data.thresholds;
  const tMin = rows[0]!.threshold;
  const tMax = rows[rows.length - 1]!.threshold;
  const x = (t: number) => M.left + ((t - tMin) / (tMax - tMin || 1)) * IW;
  const y = (v: number) => M.top + (1 - v) * IH;
  const line = (get: (r: (typeof rows)[number]) => number) =>
    rows.map((r, i) => `${i === 0 ? "M" : "L"}${x(r.threshold).toFixed(1)},${y(get(r)).toFixed(1)}`).join(" ");
  const band =
    rows.map((r, i) => `${i === 0 ? "M" : "L"}${x(r.threshold).toFixed(1)},${y(r.nearMissFalseHitRate95[1]).toFixed(1)}`).join(" ") +
    " " +
    [...rows]
      .reverse()
      .map((r) => `L${x(r.threshold).toFixed(1)},${y(r.nearMissFalseHitRate95[0]).toFixed(1)}`)
      .join(" ") +
    " Z";
  const current = rowAt(data, threshold ?? tMin);
  const last = rows[rows.length - 1]!;
  const rec = data.recommended;

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * W;
    const t = tMin + ((px - M.left) / IW) * (tMax - tMin);
    onThreshold(Math.min(tMax, Math.max(tMin, Math.round(t * 100) / 100)));
  };

  return (
    <div className="viz-root">
      <div className="legend">
        <span><i className="swatch s1" /> True repeats served from cache (cost saved)</span>
        <span><i className="swatch s2" /> Near-miss queries given a wrong answer (with 95% interval)</span>
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="chart"
        role="img"
        aria-label="Repeat hit rate and near-miss false-hit rate by similarity threshold"
        onPointerMove={onMove}
      >
        {[0, 0.25, 0.5, 0.75, 1].map((v) => (
          <g key={v}>
            <line x1={M.left} x2={M.left + IW} y1={y(v)} y2={y(v)} className="grid" />
            <text x={M.left - 8} y={y(v)} className="axis" textAnchor="end" dominantBaseline="middle">{pct(v)}</text>
          </g>
        ))}
        {rows.filter((r) => Math.round(r.threshold * 100) % 10 === 0).map((r) => (
          <text key={r.threshold} x={x(r.threshold)} y={M.top + IH + 18} className="axis" textAnchor="middle">
            {r.threshold.toFixed(2)}
          </text>
        ))}
        <text x={M.left + IW / 2} y={H - 4} className="axis" textAnchor="middle">Similarity threshold</text>

        <path d={band} className="band s2" />
        <path d={line((r) => r.repeatHitRate)} className="series s1" />
        <path d={line((r) => r.nearMissFalseHitRate)} className="series s2" />
        <text x={x(last.threshold) + 8} y={y(last.repeatHitRate)} className="label" dominantBaseline="middle">Repeats served</text>
        <text x={x(last.threshold) + 8} y={y(last.nearMissFalseHitRate) + (Math.abs(last.repeatHitRate - last.nearMissFalseHitRate) < 0.08 ? 14 : 0)} className="label" dominantBaseline="middle">Wrong answers</text>

        {rec && (
          <g>
            <line x1={x(rec.threshold)} x2={x(rec.threshold)} y1={M.top} y2={M.top + IH} className="rec" />
            <text x={x(rec.threshold) + 4} y={M.top + 10} className="axis">recommended {rec.threshold.toFixed(2)}</text>
          </g>
        )}
        <line x1={x(current.threshold)} x2={x(current.threshold)} y1={M.top} y2={M.top + IH} className="crosshair" />
        <circle cx={x(current.threshold)} cy={y(current.repeatHitRate)} r={4} className="dot s1" />
        <circle cx={x(current.threshold)} cy={y(current.nearMissFalseHitRate)} r={4} className="dot s2" />
      </svg>

      <label className="slider">
        Threshold {current.threshold.toFixed(2)}
        <input
          type="range"
          min={tMin}
          max={tMax}
          step={0.01}
          value={current.threshold}
          onChange={(e) => onThreshold(Number(e.target.value))}
        />
      </label>
      <div className="tiles">
        <div className="tile">
          <div className="label">True repeats served</div>
          <div className="value">{pct(current.repeatHitRate)}</div>
          <div className="note">{current.truePositives} of {current.positives}</div>
        </div>
        <div className="tile">
          <div className="label">Near-misses answered wrongly</div>
          <div className="value">{pct(current.nearMissFalseHitRate)}</div>
          <div className="note">
            {current.falsePositives} of {current.negatives} · 95% {pct(current.nearMissFalseHitRate95[0])}–{pct(current.nearMissFalseHitRate95[1])}
          </div>
        </div>
        <div className="tile">
          <div className="label">Wrong share of cache answers</div>
          <div className="value">{pct(current.wrongShareOfServed)}</div>
          <div className="note">on this dataset&apos;s 50/50 mix</div>
        </div>
      </div>

      <details>
        <summary className="note">Table view</summary>
        <table>
          <thead>
            <tr>
              <th className="num">Threshold</th>
              <th className="num">Repeats served</th>
              <th className="num">Near-miss wrong</th>
              <th className="num">95% interval</th>
            </tr>
          </thead>
          <tbody>
            {rows.filter((r) => Math.round(r.threshold * 100) % 5 === 0 || r.threshold === rec?.threshold).map((r) => (
              <tr key={r.threshold}>
                <td className="num">{r.threshold.toFixed(2)}</td>
                <td className="num">{r.truePositives}/{r.positives}</td>
                <td className="num">{r.falsePositives}/{r.negatives}</td>
                <td className="num">{pct(r.nearMissFalseHitRate95[0])}–{pct(r.nearMissFalseHitRate95[1])}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>

      <h2>Recommendation</h2>
      {rec ? (
        <p>
          Lowest threshold whose near-miss false-hit rate stays under {pct(data.maxFalseHitRate)} at the 95% upper bound:{" "}
          <strong>{rec.threshold.toFixed(2)}</strong>. It serves {rec.truePositives} of {rec.positives} true repeats.
        </p>
      ) : (
        <p className="error">
          No threshold keeps wrong answers under {pct(data.maxFalseHitRate)} at the 95% upper bound with this model and dataset. Leave the semantic cache off for this traffic.
        </p>
      )}
      {data.falseHitsByCategoryAtRecommended && Object.keys(data.falseHitsByCategoryAtRecommended).length > 0 && (
        <table>
          <thead>
            <tr><th>Near-miss type</th><th className="num">Wrong at recommended</th></tr>
          </thead>
          <tbody>
            {Object.entries(data.falseHitsByCategoryAtRecommended).map(([cat, v]) => (
              <tr key={cat}><td>{cat}</td><td className="num">{v.falseHits}/{v.pairs}</td></tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="note">
        Embeddings: {data.embedding.backend} · {data.embedding.model}. Dataset: {data.dataset.pairs} hand-written pairs ({data.dataset.equivalent} repeats, {data.dataset.nearMiss} near-misses), sha256 {data.dataset.sha256.slice(0, 12)}. Generated {data.generatedAt}. Near-misses are adversarial, so wrong-answer rates are a worst case.
      </p>
    </div>
  );
}
