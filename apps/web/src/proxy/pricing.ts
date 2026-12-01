import type { OpenAIUsage } from "./sse";

/**
 * Prices in USD per 1M tokens, copied from the provider's pricing page.
 * USD per 1M tokens equals micro-USD per token, so no unit conversion is
 * needed below.
 *
 * Do not fill this from memory. Copy each price from the provider's
 * pricing page, record the page and date, and add one entry per model:
 *   "model-id": { inputUsdPerMTok: 0, outputUsdPerMTok: 0, source: "url", checked: "YYYY-MM-DD" },
 * Models without an entry are logged with cost 0 and priced = false.
 */
export interface ModelPrice {
  inputUsdPerMTok: number;
  /** Omit if the model has no cached-input discount. */
  cachedInputUsdPerMTok?: number;
  outputUsdPerMTok: number;
  /** Where the price came from and when it was checked (YYYY-MM-DD). */
  source: string;
  checked: string;
}

// Keys are the model ids the provider returns in responses.
// Re-check prices on the source page before relying on them; they change.
export const PRICING: Record<string, ModelPrice> = {
  // Groq (OPENAI_BASE_URL=https://api.groq.com/openai/v1), checked
  // 2026-12-01. groq.com/pricing could not be read directly from here, so
  // these come from price trackers that copy Groq's docs and agree with
  // each other (flexprice.io/pricing-index/groq, pi.dev model pages,
  // morphllm.com/groq-pricing, Oct-Dec 2026). Cached input is 50% off.
  // An Aug 2025 Groq launch post listed higher prices ($0.10/$0.50 for 20b,
  // $0.15/$0.75 for 120b); Groq has cut them since.
  "openai/gpt-oss-120b": {
    inputUsdPerMTok: 0.15,
    cachedInputUsdPerMTok: 0.075,
    outputUsdPerMTok: 0.6,
    source: "https://flexprice.io/pricing-index/groq",
    checked: "2026-12-01",
  },
  "openai/gpt-oss-20b": {
    inputUsdPerMTok: 0.075,
    cachedInputUsdPerMTok: 0.0375,
    outputUsdPerMTok: 0.3,
    source: "https://flexprice.io/pricing-index/groq",
    checked: "2026-12-01",
  },
  "openai/gpt-oss-safeguard-20b": {
    inputUsdPerMTok: 0.075,
    cachedInputUsdPerMTok: 0.0375,
    outputUsdPerMTok: 0.3,
    source: "https://flexprice.io/pricing-index/groq",
    checked: "2026-12-01",
  },
};

/**
 * Exact match first, then the longest key that prefixes the model name,
 * so a dated snapshot like "x-2025-01-01" uses the "x" entry.
 */
export function resolvePrice(
  model: string,
  table: Record<string, ModelPrice> = PRICING,
): ModelPrice | undefined {
  if (table[model]) return table[model];
  const key = Object.keys(table)
    .filter((k) => model.startsWith(`${k}-`))
    .sort((a, b) => b.length - a.length)[0];
  return key ? table[key] : undefined;
}

export interface Cost {
  costMicroUsd: number;
  priced: boolean;
}

/**
 * Cost from the provider's own usage numbers. OpenAI counts cached tokens
 * inside prompt_tokens and reasoning tokens inside completion_tokens, so
 * cached tokens are billed at the cached rate and the rest at the input rate.
 */
export function computeCost(
  model: string,
  usage: OpenAIUsage | undefined,
  table: Record<string, ModelPrice> = PRICING,
): Cost {
  const price = resolvePrice(model, table);
  if (!usage || !price) return { costMicroUsd: 0, priced: false };
  const prompt = usage.prompt_tokens ?? 0;
  const cached = Math.min(usage.prompt_tokens_details?.cached_tokens ?? 0, prompt);
  const completion = usage.completion_tokens ?? 0;
  const cachedRate = price.cachedInputUsdPerMTok ?? price.inputUsdPerMTok;
  const micro =
    (prompt - cached) * price.inputUsdPerMTok +
    cached * cachedRate +
    completion * price.outputUsdPerMTok;
  return { costMicroUsd: Math.round(micro), priced: true };
}
