import type { SegmentType } from "./segments";

/** One stored request with its segments, in the order it was made. */
export interface WasteRequestInput {
  /** Provider-reported prompt tokens; null if the provider sent no usage. */
  providerInputTokens: number | null;
  /** Provider-reported cached prompt tokens, if any. */
  providerCachedInputTokens: number | null;
  segments: { type: SegmentType; estimatedTokens: number; contentHash: string | null }[];
}

export type LeakKind = "resent_tool_schemas" | "error_text" | "resent_history" | "tool_output";

export interface Leak {
  kind: LeakKind;
  /** Estimated input tokens attributable to this leak across the run. */
  tokens: number;
  /** Share of all input tokens in the run, 0..1. */
  shareOfInput: number;
  /** Only when an input price is given. Always an estimate. */
  estimatedCostMicroUsd: number | null;
  advice: string;
}

export interface WasteReport {
  requestCount: number;
  /** Sum of provider-reported input tokens where known, else estimates. */
  inputTokens: number;
  /** Provider-reported cached input tokens (ground truth, not estimated). */
  cachedInputTokens: number;
  /** True when every request had provider usage to calibrate against. */
  fullyCalibrated: boolean;
  /** Estimated input tokens per segment type. */
  bySegment: Partial<Record<SegmentType, number>>;
  /** Biggest first. All token figures here are estimates. */
  leaks: Leak[];
}

const ADVICE: Record<LeakKind, string> = {
  resent_tool_schemas:
    "The same tool definitions were sent again on later calls. Send only the tools a step needs, or keep them identical and first in the prompt so prompt caching can discount them.",
  error_text:
    "Failed tool output was pasted back into the context. Summarize errors in one line, or drop them once the step is retried.",
  resent_history:
    "Earlier turns were re-sent on every call. This is normal for chat agents; check the cache hit rate, and trim or summarize old turns if it is low.",
  tool_output:
    "Tool results take a large share of the prompt. Return only the fields the model needs.",
};

/**
 * Scales a request's segment estimates so they add up to the provider's
 * own prompt-token count. The tokenizer only decides the split.
 */
function calibrate(r: WasteRequestInput): { tokens: number[]; calibrated: boolean } {
  const raw = r.segments.map((s) => s.estimatedTokens);
  const sum = raw.reduce((a, b) => a + b, 0);
  if (r.providerInputTokens === null || sum === 0) return { tokens: raw, calibrated: false };
  const factor = r.providerInputTokens / sum;
  return { tokens: raw.map((t) => t * factor), calibrated: true };
}

/**
 * Explains where a run's input tokens went. Deterministic: the same
 * stored requests always give the same report.
 * `inputUsdPerMTok` (USD per 1M input tokens) turns tokens into a cost
 * estimate; leave it out when the price is not verified.
 */
export function buildWasteReport(
  requests: WasteRequestInput[],
  inputUsdPerMTok?: number,
): WasteReport {
  const bySegment: Partial<Record<SegmentType, number>> = {};
  const leakTokens: Record<LeakKind, number> = {
    resent_tool_schemas: 0,
    error_text: 0,
    resent_history: 0,
    tool_output: 0,
  };
  const seenSchemas = new Set<string>();
  let inputTokens = 0;
  let cachedInputTokens = 0;
  let fullyCalibrated = requests.length > 0;
  let previousHistory = 0;

  for (const r of requests) {
    const { tokens, calibrated } = calibrate(r);
    fullyCalibrated &&= calibrated;
    inputTokens += r.providerInputTokens ?? tokens.reduce((a, b) => a + b, 0);
    cachedInputTokens += r.providerCachedInputTokens ?? 0;

    let history = 0;
    r.segments.forEach((s, i) => {
      const t = tokens[i] ?? 0;
      bySegment[s.type] = (bySegment[s.type] ?? 0) + t;
      if (s.type === "tool_schema") {
        if (s.contentHash !== null && seenSchemas.has(s.contentHash)) leakTokens.resent_tool_schemas += t;
        if (s.contentHash !== null) seenSchemas.add(s.contentHash);
      }
      if (s.type === "retry_error") leakTokens.error_text += t;
      if (s.type === "tool_output") leakTokens.tool_output += t;
      if (s.type === "history") history += t;
    });
    // History re-sent from the previous call is at most what that call had.
    leakTokens.resent_history += Math.min(history, previousHistory);
    previousHistory = history;
  }

  const round = (n: number) => Math.round(n);
  for (const k of Object.keys(bySegment) as SegmentType[]) bySegment[k] = round(bySegment[k] ?? 0);

  const leaks = (Object.keys(leakTokens) as LeakKind[])
    .map((kind): Leak => {
      const tokens = round(leakTokens[kind]);
      return {
        kind,
        tokens,
        shareOfInput: inputTokens > 0 ? tokens / inputTokens : 0,
        estimatedCostMicroUsd:
          inputUsdPerMTok === undefined ? null : round(tokens * inputUsdPerMTok),
        advice: ADVICE[kind],
      };
    })
    .filter((l) => l.tokens > 0)
    .sort((a, b) => b.tokens - a.tokens);

  return {
    requestCount: requests.length,
    inputTokens: round(inputTokens),
    cachedInputTokens,
    fullyCalibrated,
    bySegment,
    leaks,
  };
}
