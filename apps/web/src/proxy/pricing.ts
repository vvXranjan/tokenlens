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
  // Groq (OPENAI_BASE_URL=https://api.groq.com/openai/v1). Third-party
  // listings dated Oct 2026 agree on these; an older groq.com snapshot
  // showed $0.10 / $0.50 for gpt-oss-20b. Confirm on groq.com/pricing.
  // No cached-input rate listed for these, so cached tokens bill at input.
  "openai/gpt-oss-120b": {
    inputUsdPerMTok: 0.15,
    outputUsdPerMTok: 0.6,
    source: "https://groq.com/pricing (confirm)",
    checked: "2026-12-01",
  },
  "openai/gpt-oss-20b": {
    inputUsdPerMTok: 0.075,
    outputUsdPerMTok: 0.3,
    source: "https://groq.com/pricing (confirm)",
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
