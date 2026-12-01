import type { OpenAIUsage } from "./sse";

/**
 * Prices in USD per 1M tokens, copied from the provider's pricing page.
 * USD per 1M tokens equals micro-USD per token, so no unit conversion is
 * needed below.
 *
 * Intentionally empty: do not fill this from memory. Verify each price on
 * https://openai.com/api/pricing and add one entry per model you use, e.g.
 *   "model-name": { inputUsdPerMTok: 0, cachedInputUsdPerMTok: 0, outputUsdPerMTok: 0 },
 * Models without an entry are logged with cost 0 and priced = false.
 */
export interface ModelPrice {
  inputUsdPerMTok: number;
  /** Omit if the model has no cached-input discount. */
  cachedInputUsdPerMTok?: number;
  outputUsdPerMTok: number;
}

export const PRICING: Record<string, ModelPrice> = {};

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
