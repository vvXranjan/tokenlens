import { describe, expect, it } from "vitest";
import {
  CompletionObserver,
  usageOf,
  eventData,
  isUsageOnlyChunk,
  splitSseEvents,
} from "../../src/proxy/sse";

describe("splitSseEvents", () => {
  it("keeps complete events with their terminators and returns the tail", () => {
    const { events, rest } = splitSseEvents("data: a\n\ndata: b\r\n\r\ndata: c");
    expect(events).toEqual(["data: a\n\n", "data: b\r\n\r\n"]);
    expect(rest).toBe("data: c");
  });

  it("returns nothing when no event is complete", () => {
    expect(splitSseEvents("data: partial")).toEqual({ events: [], rest: "data: partial" });
  });
});

describe("eventData", () => {
  it("joins multi-line data and strips one leading space", () => {
    expect(eventData("data: one\ndata:two\n\n")).toBe("one\ntwo");
  });

  it("returns null for comments and events without data", () => {
    expect(eventData(": keep-alive\n\n")).toBeNull();
  });
});

describe("isUsageOnlyChunk", () => {
  it("matches the final usage chunk only", () => {
    expect(isUsageOnlyChunk({ choices: [], usage: { prompt_tokens: 1 } })).toBe(true);
    expect(isUsageOnlyChunk({ choices: [{}], usage: { prompt_tokens: 1 } })).toBe(false);
    expect(isUsageOnlyChunk({ choices: [], usage: null })).toBe(false);
  });
});

describe("CompletionObserver", () => {
  it("assembles streamed tool calls split across chunks", () => {
    const o = new CompletionObserver();
    o.observeChunk(
      { model: "m", choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { name: "search", arguments: "" } }] } }] },
      10,
    );
    o.observeChunk({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '{"q":' } }] } }] }, 11);
    o.observeChunk({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '"x"}' } }] } }] }, 12);
    expect(o.toolCalls()).toEqual([{ name: "search", arguments: '{"q":"x"}' }]);
    expect(o.firstChunkAt).toBe(10);
    expect(o.model).toBe("m");
  });

  it("reads model, usage and tool calls from a non-streamed body", () => {
    const o = new CompletionObserver();
    o.observeBody({
      model: "m",
      usage: { prompt_tokens: 3, completion_tokens: 4 },
      choices: [{ message: { tool_calls: [{ function: { name: "f", arguments: "{}" } }] } }],
    });
    expect(o.usage).toEqual({ prompt_tokens: 3, completion_tokens: 4 });
    expect(o.toolCalls()).toEqual([{ name: "f", arguments: "{}" }]);
  });

  it("ignores malformed input", () => {
    const o = new CompletionObserver();
    o.observeChunk("nope", 1);
    o.observeChunk({ choices: "nope" }, 1);
    o.observeBody(null);
    expect(o.toolCalls()).toEqual([]);
    expect(o.usage).toBeUndefined();
  });
});

describe("usageOf (provider variants)", () => {
  it("reads top-level usage and Groq's x_groq.usage", () => {
    expect(usageOf({ usage: { prompt_tokens: 3 } })).toEqual({ prompt_tokens: 3 });
    expect(usageOf({ choices: [], x_groq: { usage: { prompt_tokens: 4, completion_tokens: 2 } } })).toEqual({ prompt_tokens: 4, completion_tokens: 2 });
    expect(usageOf({ usage: null })).toBeUndefined();
  });

  it("treats a Groq usage-only chunk like OpenAI's", () => {
    expect(isUsageOnlyChunk({ choices: [], x_groq: { usage: { prompt_tokens: 4 } } })).toBe(true);
    const o = new CompletionObserver();
    o.observeChunk({ model: "llama", choices: [], x_groq: { usage: { prompt_tokens: 4, completion_tokens: 2 } } }, 1);
    expect(o.usage).toEqual({ prompt_tokens: 4, completion_tokens: 2 });
  });
});
