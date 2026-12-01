import { describe, expect, it } from "vitest";
import { PRICING, computeCost, resolvePrice } from "../../src/proxy/pricing";

const meta = { source: "https://example.test", checked: "2026-01-01" };
const table = {
  "model-a": { inputUsdPerMTok: 1, cachedInputUsdPerMTok: 0.5, outputUsdPerMTok: 2, ...meta },
  "model-a-mini": { inputUsdPerMTok: 0.1, outputUsdPerMTok: 0.4, ...meta },
};

describe("resolvePrice", () => {
  it("prefers exact, then the longest prefix", () => {
    expect(resolvePrice("model-a", table)).toBe(table["model-a"]);
    expect(resolvePrice("model-a-mini-2025-01-01", table)).toBe(table["model-a-mini"]);
    expect(resolvePrice("model-a-2025-01-01", table)).toBe(table["model-a"]);
    expect(resolvePrice("model-b", table)).toBeUndefined();
  });
});

describe("computeCost", () => {
  it("bills cached tokens at the cached rate, in integer micro-USD", () => {
    const cost = computeCost(
      "model-a",
      { prompt_tokens: 100, completion_tokens: 20, prompt_tokens_details: { cached_tokens: 40 } },
      table,
    );
    // 60*1 + 40*0.5 + 20*2
    expect(cost).toEqual({ costMicroUsd: 120, priced: true });
  });

  it("uses the input rate for cached tokens when no cached rate is set", () => {
    const cost = computeCost(
      "model-a-mini",
      { prompt_tokens: 10, completion_tokens: 0, prompt_tokens_details: { cached_tokens: 10 } },
      table,
    );
    expect(cost).toEqual({ costMicroUsd: 1, priced: true });
  });

  it("is unpriced, not guessed, for unknown models or missing usage", () => {
    expect(computeCost("model-b", { prompt_tokens: 5 }, table)).toEqual({ costMicroUsd: 0, priced: false });
    expect(computeCost("model-a", undefined, table)).toEqual({ costMicroUsd: 0, priced: false });
  });

  it("every shipped price is sane and says where it came from", () => {
    for (const [model, p] of Object.entries(PRICING)) {
      expect(p.inputUsdPerMTok, model).toBeGreaterThan(0);
      expect(p.outputUsdPerMTok, model).toBeGreaterThanOrEqual(0);
      if (p.cachedInputUsdPerMTok !== undefined) expect(p.cachedInputUsdPerMTok, model).toBeLessThanOrEqual(p.inputUsdPerMTok);
      expect(p.source, model).toMatch(/^https?:\/\//);
      expect(p.checked, model).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("prices the Groq model ids exactly as Groq returns them", () => {
    expect(computeCost("openai/gpt-oss-120b", { prompt_tokens: 1_000_000, completion_tokens: 1_000_000 })).toEqual({
      costMicroUsd: 750_000,
      priced: true,
    });
  });
});
