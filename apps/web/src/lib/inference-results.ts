/** Shape of results/inference-lab.json (inference-lab/run_matrix.py) and a
 * decision guide computed only from it. */

export interface LoadLevel {
  concurrency: number;
  requests: number;
  errors: number;
  ttftMsP50: number | null;
  ttftMsP95: number | null;
  itlMsP50: number | null;
  itlMsP95: number | null;
  outputTokensPerSec: number | null;
  requestsPerSec: number | null;
}

export interface ConfigResult {
  name: string;
  model: string;
  args: string[];
  error?: string;
  gpuMemoryMiB?: number | null;
  kvCacheTokens?: number | null;
  load?: LoadLevel[];
  quality?: { tasks: number; correct: number; accuracy: number | null };
}

export interface InferenceResults {
  schema: 1;
  generatedAt: string;
  environment: { gpu: string | null; vllm: string | null };
  workload: { requests: number; maxTokens: number; concurrency: number[] };
  configs: ConfigResult[];
}

export function parseInferenceResults(v: unknown): InferenceResults | null {
  if (!v || typeof v !== "object") return null;
  const d = v as Record<string, unknown>;
  if (d.schema !== 1 || !Array.isArray(d.configs)) return null;
  const ok = d.configs.every(
    (c) => c && typeof c === "object" && typeof (c as ConfigResult).name === "string" && (!(c as ConfigResult).load || Array.isArray((c as ConfigResult).load)),
  );
  return ok ? (d as unknown as InferenceResults) : null;
}

export interface Recommendation {
  scenario: "low_traffic_chat" | "high_throughput_batch" | "memory_or_long_context";
  config: string | null;
  metric: string;
  value: number | null;
  baselineValue: number | null;
  note: string;
}

const level = (c: ConfigResult, concurrency: number) => c.load?.find((l) => l.concurrency === concurrency && l.errors < l.requests);

/**
 * Picks a config per scenario from measured numbers only. Configs whose
 * accuracy drops more than `qualityTolerance` below baseline are excluded.
 */
export function decisionGuide(r: InferenceResults, qualityTolerance = 0.05): Recommendation[] {
  const ran = r.configs.filter((c) => !c.error && c.load && c.load.length > 0);
  const baseline = ran.find((c) => c.name === "baseline");
  const baseAcc = baseline?.quality?.accuracy ?? null;
  const eligible = ran.filter((c) => baseAcc === null || (c.quality?.accuracy ?? -1) >= baseAcc - qualityTolerance);
  const levels = r.workload.concurrency.length > 0 ? r.workload.concurrency : [];
  const low = Math.min(...levels);
  const high = Math.max(...levels);
  const excluded = ran.length - eligible.length;
  const qualityNote = excluded > 0 ? ` ${excluded} config(s) excluded for losing more than ${Math.round(qualityTolerance * 100)} points of accuracy.` : "";

  const pick = (
    scenario: Recommendation["scenario"],
    metric: string,
    get: (c: ConfigResult) => number | null | undefined,
    better: "min" | "max",
    note: string,
  ): Recommendation => {
    const scored = eligible
      .map((c) => ({ c, v: get(c) }))
      .filter((x): x is { c: ConfigResult; v: number } => typeof x.v === "number");
    if (scored.length === 0) return { scenario, config: null, metric, value: null, baselineValue: null, note: "Not measured." };
    scored.sort((a, b) => (better === "min" ? a.v - b.v : b.v - a.v));
    const best = scored[0]!;
    return {
      scenario,
      config: best.c.name,
      metric,
      value: best.v,
      baselineValue: baseline ? (get(baseline) ?? null) : null,
      note: note + qualityNote,
    };
  };

  return [
    pick("low_traffic_chat", `p50 inter-token latency at concurrency ${low} (ms)`, (c) => level(c, low)?.itlMsP50, "min", "Fastest streaming for a single user."),
    pick("high_throughput_batch", `output tokens/s at concurrency ${high}`, (c) => level(c, high)?.outputTokensPerSec, "max", "Most work per GPU under load."),
    pick("memory_or_long_context", "KV-cache capacity (tokens)", (c) => c.kvCacheTokens, "max", "Most room for long prompts and many parallel requests."),
  ];
}
