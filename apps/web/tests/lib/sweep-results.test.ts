import { describe, expect, it } from "vitest";
import { parseSweepResults, rowAt } from "../../src/lib/sweep-results";

const row = (t: number, tp = 10, fp = 1) => ({
  threshold: t,
  truePositives: tp,
  falsePositives: fp,
  positives: 50,
  negatives: 50,
  repeatHitRate: tp / 50,
  nearMissFalseHitRate: fp / 50,
  nearMissFalseHitRate95: [0, 0.1],
  wrongShareOfServed: fp / (tp + fp),
});
const valid = {
  schema: 1,
  generatedAt: "2026-12-01T00:00:00+00:00",
  embedding: { backend: "local", model: "m" },
  dataset: { file: "f", sha256: "x", pairs: 100, equivalent: 50, nearMiss: 50 },
  maxFalseHitRate: 0.05,
  recommended: row(0.9),
  falseHitsByCategoryAtRecommended: {},
  thresholds: [row(0.9), row(0.5)],
};

describe("parseSweepResults", () => {
  it("accepts a valid file and sorts thresholds", () => {
    const r = parseSweepResults(valid)!;
    expect(r.thresholds.map((x) => x.threshold)).toEqual([0.5, 0.9]);
  });

  it("rejects wrong schema, empty rows and malformed rows", () => {
    expect(parseSweepResults({ ...valid, schema: 2 })).toBeNull();
    expect(parseSweepResults({ ...valid, thresholds: [] })).toBeNull();
    expect(parseSweepResults({ ...valid, thresholds: [{ threshold: "x" }] })).toBeNull();
    expect(parseSweepResults(null)).toBeNull();
  });

  it("accepts a run with no recommended threshold", () => {
    expect(parseSweepResults({ ...valid, recommended: null })).not.toBeNull();
  });
});

describe("rowAt", () => {
  it("picks the grid row at or just above the threshold", () => {
    const r = parseSweepResults(valid)!;
    expect(rowAt(r, 0.5).threshold).toBe(0.5);
    expect(rowAt(r, 0.7).threshold).toBe(0.9);
    expect(rowAt(r, 0.99).threshold).toBe(0.9);
  });
});
