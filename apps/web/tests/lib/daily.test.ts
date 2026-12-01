import { describe, expect, it } from "vitest";
import { fillDays, niceMax } from "../../src/lib/daily";

describe("fillDays", () => {
  it("returns one entry per day ending today, filling gaps with zeros", () => {
    const out = fillDays(
      [{ day: "2026-12-01", requests: 3, inputTokens: 100, cachedInputTokens: 40, cost: 5 }],
      3,
      new Date("2026-12-01T18:00:00Z"),
    );
    expect(out.map((d) => [d.day, d.requests])).toEqual([
      ["2026-11-29", 0],
      ["2026-11-30", 0],
      ["2026-12-01", 3],
    ]);
  });
});

describe("niceMax", () => {
  it("rounds up to a readable axis maximum", () => {
    expect(niceMax(0)).toBe(1);
    expect(niceMax(86_000)).toBe(100_000);
    expect(niceMax(42)).toBe(50);
    expect(niceMax(2100)).toBe(2500);
    expect(niceMax(1000)).toBe(1000);
  });
});
