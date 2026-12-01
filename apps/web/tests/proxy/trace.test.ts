import { describe, expect, it } from "vitest";
import { usageColumns } from "../../src/proxy/trace";

describe("usageColumns", () => {
  it("maps provider usage to provider_* columns", () => {
    expect(
      usageColumns({
        prompt_tokens: 100,
        completion_tokens: 20,
        prompt_tokens_details: { cached_tokens: 40 },
        completion_tokens_details: { reasoning_tokens: 5 },
      }),
    ).toEqual({
      providerInputTokens: 100,
      providerOutputTokens: 20,
      providerCachedInputTokens: 40,
      providerReasoningTokens: 5,
    });
  });

  it("leaves unknown usage as null instead of 0", () => {
    expect(usageColumns(undefined)).toEqual({
      providerInputTokens: null,
      providerOutputTokens: null,
      providerCachedInputTokens: null,
      providerReasoningTokens: null,
    });
  });
});
