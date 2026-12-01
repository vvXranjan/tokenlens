import { describe, expect, it } from "vitest";
import { normalizeText, textSimilarity } from "../src/similarity";

describe("textSimilarity", () => {
  it("is 1 for text that differs only in case and spacing", () => {
    expect(textSimilarity("Let me  check the file", "let me check the FILE ")).toBe(1);
  });

  it("is high for a one-word change and low for unrelated text", () => {
    const a = "I will search the docs for the retry policy again.";
    expect(textSimilarity(a, a.replace("again", "now"))).toBeGreaterThan(0.75);
    expect(textSimilarity(a, "The deployment finished and all tests passed.")).toBeLessThan(0.2);
  });

  it("handles empty and very short text", () => {
    expect(textSimilarity("", "")).toBe(1);
    expect(textSimilarity("", "x")).toBe(0);
    expect(textSimilarity("ok", "OK")).toBe(1);
  });

  it("normalizes whitespace, case and punctuation", () => {
    expect(normalizeText("  A\n\tB  ")).toBe("a b");
    expect(normalizeText("Done. Let's go!")).toBe("done let s go");
  });
});
