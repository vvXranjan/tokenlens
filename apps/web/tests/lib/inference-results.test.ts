import { describe, expect, it } from "vitest";
import { type ConfigResult, decisionGuide, parseInferenceResults } from "../../src/lib/inference-results";

const lvl = (concurrency: number, itl: number, tps: number) => ({
  concurrency,
  requests: 10,
  errors: 0,
  ttftMsP50: 50,
  ttftMsP95: 80,
  itlMsP50: itl,
  itlMsP95: itl * 1.5,
  outputTokensPerSec: tps,
  requestsPerSec: 1,
});
const cfg = (name: string, itlLow: number, tpsHigh: number, kv: number, acc: number): ConfigResult => ({
  name,
  model: "m",
  args: [],
  kvCacheTokens: kv,
  load: [lvl(1, itlLow, 50), lvl(32, 30, tpsHigh)],
  quality: { tasks: 60, correct: Math.round(acc * 60), accuracy: acc },
});
const results = (configs: ConfigResult[]) =>
  parseInferenceResults({
    schema: 1,
    generatedAt: "t",
    environment: { gpu: "stub", vllm: "x" },
    workload: { requests: 10, maxTokens: 64, concurrency: [1, 32] },
    configs,
  })!;

describe("decisionGuide", () => {
  it("picks per scenario from the measured numbers", () => {
    const g = decisionGuide(
      results([cfg("baseline", 20, 900, 100_000, 0.9), cfg("spec_ngram", 12, 850, 100_000, 0.9), cfg("awq", 18, 1200, 300_000, 0.88)]),
    );
    expect(g.map((r) => [r.scenario, r.config])).toEqual([
      ["low_traffic_chat", "spec_ngram"],
      ["high_throughput_batch", "awq"],
      ["memory_or_long_context", "awq"],
    ]);
    expect(g[1]!.baselineValue).toBe(900);
  });

  it("excludes configs that lose too much accuracy", () => {
    const g = decisionGuide(results([cfg("baseline", 20, 900, 100_000, 0.9), cfg("awq", 10, 2000, 400_000, 0.7)]));
    expect(g.every((r) => r.config === "baseline")).toBe(true);
    expect(g[0]!.note).toMatch(/1 config\(s\) excluded/);
  });

  it("ignores configs that failed to start and reports unmeasured scenarios", () => {
    const r = results([{ name: "baseline", model: "m", args: [], error: "no GPU" }]);
    expect(decisionGuide(r).every((x) => x.config === null && x.note === "Not measured.")).toBe(true);
  });
});

describe("parseInferenceResults", () => {
  it("rejects malformed files", () => {
    expect(parseInferenceResults({ schema: 2, configs: [] })).toBeNull();
    expect(parseInferenceResults({ schema: 1, configs: [{ name: 3 }] })).toBeNull();
    expect(parseInferenceResults(null)).toBeNull();
  });
});
