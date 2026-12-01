import { describe, expect, it } from "vitest";
import { buildWasteReport, type WasteRequestInput } from "../src/waste";

const req = (
  providerInputTokens: number | null,
  segments: WasteRequestInput["segments"],
  cached: number | null = null,
): WasteRequestInput => ({ providerInputTokens, providerCachedInputTokens: cached, segments });

describe("buildWasteReport", () => {
  const run = [
    req(1000, [
      { type: "tool_schema", estimatedTokens: 300, contentHash: "S" },
      { type: "system", estimatedTokens: 100, contentHash: "a" },
      { type: "history", estimatedTokens: 100, contentHash: "h1" },
    ]),
    req(1200, [
      { type: "tool_schema", estimatedTokens: 300, contentHash: "S" },
      { type: "system", estimatedTokens: 100, contentHash: "a" },
      { type: "history", estimatedTokens: 150, contentHash: "h2" },
      { type: "retry_error", estimatedTokens: 50, contentHash: "e" },
    ], 400),
  ];

  it("calibrates estimates to the provider's prompt tokens", () => {
    const r = buildWasteReport(run);
    expect(r.inputTokens).toBe(2200);
    expect(r.cachedInputTokens).toBe(400);
    expect(r.fullyCalibrated).toBe(true);
    // request 1: factor 2; request 2: factor 2
    expect(r.bySegment).toEqual({ tool_schema: 1200, system: 400, history: 500, retry_error: 100 });
  });

  it("counts schemas sent again, error text and re-sent history as leaks, biggest first", () => {
    const r = buildWasteReport(run);
    expect(r.leaks.map((l) => [l.kind, l.tokens])).toEqual([
      ["resent_tool_schemas", 600],
      ["resent_history", 200],
      ["error_text", 100],
    ]);
    expect(r.leaks[0]!.shareOfInput).toBeCloseTo(600 / 2200);
    expect(r.leaks[0]!.estimatedCostMicroUsd).toBeNull();
  });

  it("prices leaks only when an input price is given", () => {
    expect(buildWasteReport(run, 2).leaks[0]!.estimatedCostMicroUsd).toBe(1200);
  });

  it("does not count a changed schema as a resend", () => {
    const r = buildWasteReport([
      req(100, [{ type: "tool_schema", estimatedTokens: 100, contentHash: "A" }]),
      req(100, [{ type: "tool_schema", estimatedTokens: 100, contentHash: "B" }]),
    ]);
    expect(r.leaks.find((l) => l.kind === "resent_tool_schemas")).toBeUndefined();
  });

  it("falls back to raw estimates without provider usage and says so", () => {
    const r = buildWasteReport([req(null, [{ type: "history", estimatedTokens: 40, contentHash: null }])]);
    expect(r).toMatchObject({ inputTokens: 40, fullyCalibrated: false, bySegment: { history: 40 } });
  });

  it("handles an empty run", () => {
    expect(buildWasteReport([])).toMatchObject({ requestCount: 0, inputTokens: 0, fullyCalibrated: false, leaks: [] });
  });
});
