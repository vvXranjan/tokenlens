import { describe, expect, it } from "vitest";
import { reconcileSpend } from "../../src/db/reconcile";

describe("reconcileSpend", () => {
  it("reports zero drift when Redis matches Postgres", () => {
    const r = reconcileSpend(1_500_000, 1_500_000);
    expect(r.driftMicroUsd).toBe(0);
    expect(r.withinTolerance).toBe(true);
  });

  it("flags Redis under-counting (missed increment) with negative drift", () => {
    const r = reconcileSpend(900_000, 1_000_000);
    expect(r.driftMicroUsd).toBe(-100_000);
    expect(r.withinTolerance).toBe(false);
  });

  it("flags Redis over-counting (increment without a trace row) with positive drift", () => {
    const r = reconcileSpend(1_100_000, 1_000_000);
    expect(r.driftMicroUsd).toBe(100_000);
    expect(r.withinTolerance).toBe(false);
  });

  it("allows drift inside the tolerance, in either direction", () => {
    expect(reconcileSpend(1_000_050, 1_000_000, 100).withinTolerance).toBe(true);
    expect(reconcileSpend(999_950, 1_000_000, 100).withinTolerance).toBe(true);
    expect(reconcileSpend(1_000_101, 1_000_000, 100).withinTolerance).toBe(false);
  });

  it("always treats Postgres as authoritative", () => {
    expect(reconcileSpend(5, 42).authoritativeMicroUsd).toBe(42);
  });

  it("rejects floats, negatives and unsafe integers (money is integer micro-USD)", () => {
    expect(() => reconcileSpend(1.5, 1)).toThrow(RangeError);
    expect(() => reconcileSpend(1, -1)).toThrow(RangeError);
    expect(() => reconcileSpend(1, 1, 0.5)).toThrow(RangeError);
    expect(() => reconcileSpend(Number.MAX_SAFE_INTEGER + 1, 1)).toThrow(RangeError);
  });
});
