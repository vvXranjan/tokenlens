import { describe, expect, it } from "vitest";
import { wasteForRun } from "../../src/lib/run-waste";

describe("wasteForRun", () => {
  it("groups stored segments by request and builds the report", () => {
    const reqs = [
      { id: "a", model: "m", providerInputTokens: 200, providerCachedInputTokens: null },
      { id: "b", model: "m", providerInputTokens: 200, providerCachedInputTokens: 100 },
    ];
    const segs = [
      { requestId: "a", segmentType: "tool_schema" as const, estimatedTokenCount: 100, contentHash: "S" },
      { requestId: "a", segmentType: "history" as const, estimatedTokenCount: 100, contentHash: "h" },
      { requestId: "b", segmentType: "tool_schema" as const, estimatedTokenCount: 100, contentHash: "S" },
      { requestId: "b", segmentType: "history" as const, estimatedTokenCount: 100, contentHash: "h2" },
    ];
    const r = wasteForRun(reqs, segs);
    expect(r.requestCount).toBe(2);
    expect(r.cachedInputTokens).toBe(100);
    expect(r.leaks[0]).toMatchObject({ kind: "resent_tool_schemas", tokens: 100, estimatedCostMicroUsd: null });
  });
});
