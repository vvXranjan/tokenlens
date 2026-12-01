import { describe, expect, it } from "vitest";
import { formatDate, formatPercent, formatTokens, formatUsd, isUuid } from "../../src/lib/format";

describe("format helpers", () => {
  it("formats micro-USD", () => {
    expect(formatUsd(0)).toBe("$0");
    expect(formatUsd(1_500_000)).toBe("$1.50");
    expect(formatUsd(120)).toBe("$0.00012");
    expect(formatUsd(62)).toBe("$0.000062");
    expect(formatUsd(4_500)).toBe("$0.0045");
  });

  it("formats tokens and keeps unknown as a dash", () => {
    expect(formatTokens(null)).toBe("—");
    expect(formatTokens(950)).toBe("950");
    expect(formatTokens(12_400)).toBe("12k");
    expect(formatTokens(2_300_000)).toBe("2.3M");
  });

  it("formats percent and dates", () => {
    expect(formatPercent(0.273)).toBe("27%");
    expect(formatDate(new Date("2026-12-01T08:30:00Z"))).toBe("2026-12-01 08:30 UTC");
  });

  it("validates run ids before they reach the database", () => {
    expect(isUuid("6f1c2a3b-1234-4abc-9def-0123456789ab")).toBe(true);
    expect(isUuid("1; drop table runs")).toBe(false);
  });
});
