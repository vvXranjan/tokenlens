import { describe, expect, it } from "vitest";
import { FormError, parseNameList, parsePolicyForm, parsePositiveInt, parseUsd } from "../../src/lib/forms";

describe("form parsing", () => {
  it("parses dollars to integer micro-USD without float error", () => {
    expect(parseUsd("2", "x")).toBe(2_000_000);
    expect(parseUsd("$0.10", "x")).toBe(100_000);
    expect(parseUsd("19.999999", "x")).toBe(19_999_999);
    expect(parseUsd(" ", "x")).toBeNull();
    expect(() => parseUsd("-1", "x")).toThrow(FormError);
    expect(() => parseUsd("1.2345678", "x")).toThrow(FormError);
  });

  it("parses step limits", () => {
    expect(parsePositiveInt("25", "x")).toBe(25);
    expect(parsePositiveInt("", "x")).toBeNull();
    expect(() => parsePositiveInt("0", "x")).toThrow(FormError);
    expect(() => parsePositiveInt("3.5", "x")).toThrow(FormError);
  });

  it("parses tool lists and drops duplicates", () => {
    expect(parseNameList("a, b\nc, a")).toEqual(["a", "b", "c"]);
    expect(parseNameList("  ")).toBeNull();
  });

  it("rejects a tool that is both allowed and denied", () => {
    const form: Record<string, string> = { agentName: "ops", toolAllowlist: "shell, search", toolDenylist: "shell" };
    expect(() => parsePolicyForm((k) => form[k])).toThrow(/both allowed and denied: shell/);
  });

  it("builds a full policy", () => {
    const form: Record<string, string> = { agentName: "*", maxStepsPerRun: "40", runBudget: "1.5", approvalThreshold: "", toolDenylist: "shell" };
    expect(parsePolicyForm((k) => form[k])).toEqual({
      agentName: "*",
      maxStepsPerRun: 40,
      runBudgetMicroUsd: 1_500_000,
      approvalThresholdMicroUsd: null,
      toolAllowlist: null,
      toolDenylist: ["shell"],
    });
  });
});
