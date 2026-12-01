import { describe, expect, it } from "vitest";
import { periodStart } from "../../src/guardrails/period";

describe("periodStart", () => {
  const now = new Date("2026-12-15T18:45:00Z");
  it("is UTC midnight for daily and the 1st for monthly", () => {
    expect(periodStart("daily", now)?.toISOString()).toBe("2026-12-15T00:00:00.000Z");
    expect(periodStart("monthly", now)?.toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(periodStart("total", now)).toBeNull();
  });
});
