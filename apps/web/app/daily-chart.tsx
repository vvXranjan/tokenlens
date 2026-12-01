"use client";

import { useState } from "react";
import type { DayUsage } from "../src/lib/daily";
import { niceMax } from "../src/lib/daily";
import { formatTokens, formatUsd } from "../src/lib/format";

const W = 760;
const H = 210;
const M = { top: 12, right: 12, bottom: 28, left: 52 };
const IW = W - M.left - M.right;
const IH = H - M.top - M.bottom;

/** Input tokens per day, split into fresh vs served from the provider's prompt cache. */
export function DailyChart({ days }: { days: DayUsage[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = niceMax(Math.max(...days.map((d) => d.inputTokens), 0));
  const band = IW / days.length;
  const barW = Math.max(4, Math.min(28, band * 0.56));
  const y = (v: number) => M.top + IH - (v / max) * IH;
  const h = (v: number) => (v / max) * IH;
  const active = hover === null ? null : days[hover]!;

  return (
    <div className="viz-root chart-wrap">
      <div className="legend">
        <span><i className="swatch s1" /> Fresh input tokens</span>
        <span><i className="swatch s2" /> Served from prompt cache</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label="Input tokens per day" onPointerLeave={() => setHover(null)}>
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line x1={M.left} x2={M.left + IW} y1={y(max * f)} y2={y(max * f)} className="grid" />
            <text x={M.left - 8} y={y(max * f)} className="axis" textAnchor="end" dominantBaseline="middle">
              {formatTokens(max * f)}
            </text>
          </g>
        ))}
        {days.map((d, i) => {
          const cx = M.left + band * i + band / 2;
          const fresh = Math.max(0, d.inputTokens - d.cachedInputTokens);
          const freshH = h(fresh);
          const cachedH = h(d.cachedInputTokens);
          const gap = freshH > 0 && cachedH > 0 ? 2 : 0;
          return (
            <g key={d.day} onPointerEnter={() => setHover(i)} opacity={hover === null || hover === i ? 1 : 0.55}>
              {/* full-height hit target, larger than the bar */}
              <rect x={cx - band / 2} y={M.top} width={band} height={IH} fill="transparent" />
              {freshH > 0 && <path d={roundedTop(cx - barW / 2, y(fresh), barW, freshH, cachedH > 0 ? 0 : 4)} className="bar s1" />}
              {cachedH > 0 && <path d={roundedTop(cx - barW / 2, y(d.inputTokens), barW, Math.max(0, cachedH - gap), 4)} className="bar s2" />}
              {showLabel(i, days.length) && (
                <text x={cx} y={M.top + IH + 18} className="axis" textAnchor="middle">
                  {d.day.slice(5)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <div className="chart-tip" aria-live="polite">
        {active ? (
          <>
            <strong>{active.day}</strong> · {active.requests} requests · {formatTokens(active.inputTokens)} input ({formatTokens(active.cachedInputTokens)} cached) · {formatUsd(active.cost)}
          </>
        ) : (
          <span className="note">Hover a day for details. Last {days.length} days, UTC.</span>
        )}
      </div>
      <details>
        <summary className="note">Table view</summary>
        <table>
          <thead>
            <tr><th>Day</th><th className="num">Requests</th><th className="num">Input</th><th className="num">Cached</th><th className="num">Cost</th></tr>
          </thead>
          <tbody>
            {days.filter((d) => d.requests > 0).map((d) => (
              <tr key={d.day}>
                <td>{d.day}</td>
                <td className="num">{d.requests}</td>
                <td className="num">{formatTokens(d.inputTokens)}</td>
                <td className="num">{formatTokens(d.cachedInputTokens)}</td>
                <td className="num">{formatUsd(d.cost)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

/** About 7 date labels, always the last day, never two crowded together. */
function showLabel(i: number, n: number): boolean {
  const step = Math.ceil(n / 7);
  if (i === n - 1) return true;
  return i % step === 0 && n - 1 - i >= step;
}

/** Bar anchored at the baseline with rounded top corners only. */
function roundedTop(x: number, y: number, w: number, h: number, r: number): string {
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h} V${y + rr} Q${x},${y} ${x + rr},${y} H${x + w - rr} Q${x + w},${y} ${x + w},${y + rr} V${y + h} Z`;
}
