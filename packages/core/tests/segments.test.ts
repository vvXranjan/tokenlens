import { describe, expect, it } from "vitest";
import { estimateTokens, segmentPrompt } from "../src/segments";
import { looksLikeError, messageText } from "../src/messages";

const tools = [{ type: "function", function: { name: "search", parameters: { type: "object" } } }];

describe("segmentPrompt", () => {
  it("splits a typical agent prompt into one segment per type", () => {
    const segs = segmentPrompt({
      tools,
      messages: [
        { role: "system", content: "You are an agent." },
        { role: "user", content: "Find the bug." },
        { role: "assistant", content: null, tool_calls: [{ id: "c1", function: { name: "search", arguments: '{"q":"bug"}' } }] },
        { role: "tool", tool_call_id: "c1", content: "file.ts line 4" },
        { role: "assistant", content: null, tool_calls: [{ id: "c2", function: { name: "search", arguments: '{"q":"x"}' } }] },
        { role: "tool", tool_call_id: "c2", content: '{"error":"rate limited"}' },
      ],
    });
    expect(segs.map((s) => [s.type, s.position])).toEqual([
      ["tool_schema", 0],
      ["system", 1],
      ["history", 2],
      ["tool_output", 3],
      ["retry_error", 4],
    ]);
    const history = segs.find((s) => s.type === "history")!;
    expect(history.text).toContain('search({"q":"bug"})');
    expect(history.estimatedTokens).toBe(estimateTokens(history.text));
  });

  it("treats developer messages as system and reads content parts", () => {
    const segs = segmentPrompt({
      messages: [{ role: "developer", content: [{ type: "text", text: "Rules" }, { type: "image_url" }] }],
    });
    expect(segs).toEqual([{ type: "system", position: 0, estimatedTokens: 2, text: "Rules" }]);
  });

  it("gives the same schema text regardless of key order", () => {
    const a = segmentPrompt({ tools: [{ b: 1, a: { d: 1, c: 2 } }] })[0]!.text;
    const b = segmentPrompt({ tools: [{ a: { c: 2, d: 1 }, b: 1 }] })[0]!.text;
    expect(a).toBe(b);
  });

  it("returns nothing for an empty request", () => {
    expect(segmentPrompt({})).toEqual([]);
  });

  it("accepts a custom tokenizer", () => {
    expect(segmentPrompt({ messages: [{ role: "user", content: "a b c" }] }, () => 99)[0]!.estimatedTokens).toBe(99);
  });
});

describe("looksLikeError", () => {
  it("flags only unambiguous error shapes", () => {
    expect(looksLikeError("Error: ENOENT")).toBe(true);
    expect(looksLikeError("Traceback (most recent call last):\n ...")).toBe(true);
    expect(looksLikeError('{"error": {"message": "x"}}')).toBe(true);
    expect(looksLikeError('{"error": null, "data": 1}')).toBe(false);
    expect(looksLikeError("The error rate dropped to 1%.")).toBe(false);
  });
});

describe("messageText", () => {
  it("handles strings, parts and junk", () => {
    expect(messageText("hi")).toBe("hi");
    expect(messageText([{ type: "text", text: "a" }, { type: "text", text: "b" }])).toBe("a\nb");
    expect(messageText(null)).toBe("");
  });
});
