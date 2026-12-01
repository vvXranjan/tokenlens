import { describe, expect, it } from "vitest";
import {
  cachedCompletionBody,
  cachedCompletionStream,
  isCacheableCompletion,
  semanticCacheEligibility,
} from "../src/semantic-cache";

const ask = (content: unknown, extra: Record<string, unknown> = {}) => ({
  model: "m",
  messages: [{ role: "system", content: "Be brief." }, { role: "user", content }],
  ...extra,
});

describe("semanticCacheEligibility", () => {
  it("accepts a plain question and keys on model + earlier context", () => {
    const e = semanticCacheEligibility(ask("What is your refund policy?"));
    expect(e).toMatchObject({ eligible: true, queryText: "What is your refund policy?" });
    const other = semanticCacheEligibility({ ...ask("x"), messages: [{ role: "system", content: "Be long." }, { role: "user", content: "x" }] });
    expect(e.eligible && other.eligible && e.partitionInput !== other.partitionInput).toBe(true);
  });

  it("separates partitions by model and sampling settings", () => {
    const a = semanticCacheEligibility(ask("q"));
    const b = semanticCacheEligibility(ask("q", { model: "other" }));
    const c = semanticCacheEligibility(ask("q", { temperature: 1.2 }));
    const keys = [a, b, c].map((e) => (e.eligible ? e.partitionInput : ""));
    expect(new Set(keys).size).toBe(3);
  });

  it.each([
    ["tools offered", ask("q", { tools: [{ type: "function" }] })],
    ["per-user request", ask("q", { user: "u1" })],
    ["multiple choices requested", ask("q", { n: 3 })],
    ["logprobs requested", ask("q", { logprobs: true })],
    ["non-text content", ask([{ type: "image_url", image_url: { url: "x" } }])],
    ["empty query", ask("   ")],
    ["query too long", ask("x".repeat(2001))],
  ])("refuses: %s", (reason, body) => {
    expect(semanticCacheEligibility(body)).toEqual({ eligible: false, reason });
  });

  it("refuses conversations with tool calls or a non-user last turn", () => {
    expect(
      semanticCacheEligibility({
        model: "m",
        messages: [
          { role: "assistant", content: null, tool_calls: [{ id: "a" }] },
          { role: "user", content: "q" },
        ],
      }),
    ).toEqual({ eligible: false, reason: "conversation contains tool calls" });
    expect(semanticCacheEligibility({ model: "m", messages: [{ role: "assistant", content: "hi" }] })).toEqual({
      eligible: false,
      reason: "last message is not from the user",
    });
  });
});

describe("cached responses", () => {
  const entry = { model: "m", content: "Refunds take 5 days.", finishReason: "stop" };

  it("only caches finished plain-text answers", () => {
    expect(isCacheableCompletion({ content: "ok", finishReason: "stop", toolCalls: 0 })).toBe(true);
    expect(isCacheableCompletion({ content: "ok", finishReason: "length", toolCalls: 0 })).toBe(false);
    expect(isCacheableCompletion({ content: "", finishReason: "stop", toolCalls: 0 })).toBe(false);
    expect(isCacheableCompletion({ content: "ok", finishReason: "stop", toolCalls: 1 })).toBe(false);
  });

  it("builds an OpenAI-shaped body with zero usage", () => {
    expect(cachedCompletionBody(entry, "tl-1", 100)).toMatchObject({
      id: "tl-1",
      object: "chat.completion",
      choices: [{ message: { content: "Refunds take 5 days." }, finish_reason: "stop" }],
      usage: { total_tokens: 0 },
    });
  });

  it("builds a valid SSE stream, with a usage chunk only when asked", () => {
    const s = cachedCompletionStream(entry, "tl-1", 100, false);
    expect(s.endsWith("data: [DONE]\n\n")).toBe(true);
    expect(s.split("\n\n").filter(Boolean)).toHaveLength(3);
    expect(cachedCompletionStream(entry, "tl-1", 100, true).split("\n\n").filter(Boolean)).toHaveLength(4);
  });
});
