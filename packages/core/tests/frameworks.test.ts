import { describe, expect, it } from "vitest";
import { detectLoop, normalizeMessages, parsePythonLiteral, segmentPrompt, stepsFromMessages } from "../src/index";

// Shapes copied from a real smolagents 1.26 ToolCallingAgent request.
const call = (id: string, name: string, args: string) =>
  ({ role: "assistant", content: [{ type: "text", text: `Calling tools:\n[{'id': '${id}', 'type': 'function', 'function': {'name': '${name}', 'arguments': ${args}}}]` }] });
const obs = (text: string) => ({ role: "user", content: [{ type: "text", text: `Observation:\n${text}` }] });

const smolLoop = [
  { role: "system", content: "You are an expert assistant who can solve any task using tool calls." },
  { role: "user", content: "New task:\nWhat is the invoice total for order 1042?" },
  call("c1", "get_invoice", "{'order_id': '1042'}"),
  obs("Error: billing service timeout (503). Please try again."),
  call("c2", "get_invoice", "{'order_id': '1042'}"),
  obs("Error: billing service timeout (503). Please try again."),
  call("c3", "get_invoice", "{'order_id': '1042'}"),
  obs("Error: billing service timeout (503). Please try again."),
];

const id = (s: string) => s;

describe("smolagents text-encoded tool calls", () => {
  it("become standard tool calls and tool results", () => {
    const out = normalizeMessages(smolLoop);
    expect(out[2]).toEqual({ role: "assistant", content: "", tool_calls: [{ id: "c1", function: { name: "get_invoice", arguments: '{"order_id":"1042"}' } }] });
    expect(out[3]).toEqual({ role: "tool", tool_call_id: "c1", content: "Error: billing service timeout (503). Please try again." });
  });

  it("let the loop guard see repeated identical calls", () => {
    const steps = stepsFromMessages(smolLoop, id, id);
    expect(steps).toHaveLength(3);
    expect(steps.every((s) => s.toolName === "get_invoice")).toBe(true);
    const result = detectLoop(steps);
    expect(result.signals.map((s) => s.type)).toContain("repeated_call");
  });

  it("count failing observations as retries, not history", () => {
    const types = segmentPrompt({ messages: smolLoop }).map((s) => s.type);
    expect(types).toContain("retry_error");
    const history = segmentPrompt({ messages: smolLoop }).find((s) => s.type === "history")!;
    expect(history.text).not.toContain("Observation:");
  });

  it("maps agent-level errors by call id", () => {
    const out = normalizeMessages([
      call("c9", "calculator", "{'expression': '1/0'}"),
      { role: "user", content: "Call id: c9\nError:\nTool raised ZeroDivisionError\nNow let's retry: take care" },
    ]);
    expect(out[1]).toMatchObject({ role: "tool", tool_call_id: "c9" });
    expect(String(out[1]!.content)).toMatch(/^Error:/);
  });

  it("leaves ordinary conversations and malformed text alone", () => {
    const plain = [
      { role: "user", content: "Observation:\nthis is just a user writing" },
      { role: "assistant", content: "Calling tools:\nnot a list" },
      { role: "assistant", content: null, tool_calls: [{ id: "x", function: { name: "f", arguments: "{}" } }] },
    ];
    expect(normalizeMessages(plain)).toEqual(plain);
  });
});

describe("parsePythonLiteral", () => {
  it("parses what str() of dicts and lists produces", () => {
    expect(parsePythonLiteral(`[{'a': 1, "b": 'it\\'s', 'c': [True, False, None], 'd': (1, -2.5), 'e': '\\n\\x41'}]`)).toEqual([
      { a: 1, b: "it's", c: [true, false, null], d: [1, -2.5], e: "\nA" },
    ]);
  });

  it("refuses anything that is not a literal", () => {
    expect(() => parsePythonLiteral("__import__('os')")).toThrow();
    expect(() => parsePythonLiteral("[1, 2")).toThrow();
    expect(() => parsePythonLiteral("[1] extra")).toThrow();
  });
});
