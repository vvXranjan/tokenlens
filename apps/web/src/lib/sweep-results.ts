/** Shape of results/semantic-cache-sweep.json (written by evals/semantic_cache/sweep.py). */

export interface SweepRow {
  threshold: number;
  truePositives: number;
  falsePositives: number;
  positives: number;
  negatives: number;
  repeatHitRate: number;
  nearMissFalseHitRate: number;
  nearMissFalseHitRate95: [number, number];
  wrongShareOfServed: number;
}

export interface SweepResults {
  schema: 1;
  generatedAt: string;
  embedding: { backend: string; model: string };
  dataset: { file: string; sha256: string; pairs: number; equivalent: number; nearMiss: number };
  maxFalseHitRate: number;
  recommended: SweepRow | null;
  falseHitsByCategoryAtRecommended: Record<string, { pairs: number; falseHits: number }> | null;
  thresholds: SweepRow[];
}

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function isRow(v: unknown): v is SweepRow {
  if (!v || typeof v !== "object") return false;
  const r = v as Record<string, unknown>;
  const ci = r.nearMissFalseHitRate95;
  return (
    isNum(r.threshold) &&
    isNum(r.truePositives) &&
    isNum(r.falsePositives) &&
    isNum(r.positives) &&
    isNum(r.negatives) &&
    isNum(r.repeatHitRate) &&
    isNum(r.nearMissFalseHitRate) &&
    isNum(r.wrongShareOfServed) &&
    Array.isArray(ci) &&
    ci.length === 2 &&
    isNum(ci[0]) &&
    isNum(ci[1])
  );
}

/** Validates an untrusted results file; returns null if it is not usable. */
export function parseSweepResults(v: unknown): SweepResults | null {
  if (!v || typeof v !== "object") return null;
  const d = v as Record<string, unknown>;
  if (d.schema !== 1 || !Array.isArray(d.thresholds) || d.thresholds.length === 0) return null;
  if (!d.thresholds.every(isRow)) return null;
  if (d.recommended !== null && !isRow(d.recommended)) return null;
  const emb = d.embedding as Record<string, unknown> | undefined;
  const ds = d.dataset as Record<string, unknown> | undefined;
  if (!emb || typeof emb.model !== "string" || !ds || !isNum(ds.pairs)) return null;
  return {
    ...(d as unknown as SweepResults),
    thresholds: [...(d.thresholds as SweepRow[])].sort((a, b) => a.threshold - b.threshold),
  };
}

/** Row at or just above a threshold (the sweep grid is discrete). */
export function rowAt(results: SweepResults, threshold: number): SweepRow {
  const rows = results.thresholds;
  return rows.find((r) => r.threshold >= threshold - 1e-9) ?? rows[rows.length - 1]!;
}
