import { describe, expect, it } from "vitest";
import { detectLoop } from "../src/loop";
import { stepsFromMessages } from "../src/steps";

const id = (s: string) => `h(${s})`;

describe("stepsFromMessages", () => {
  it("pairs tool calls with their results and keeps plain text", () => {
    const steps = stepsFromMessages(
      [
        { role: "user", content: "go" },
        { role: "assistant", content: "Thinking." },
        { role: "assistant", content: null, tool_calls: [{ id: "a", function: { name: "read", arguments: "{}" } }] },
        { role: "tool", tool_call_id: "a", content: "data" },
        { role: "assistant", content: null, tool_calls: [{ id: "b", function: { name: "write", arguments: "{x}" } }] },
      ],
      id,
      id,
    );
    expect(steps).toEqual([
      { output: "Thinking." },
      { toolName: "read", argsHash: "h({})", resultHash: "h(data)" },
      { toolName: "write", argsHash: "h({x})", resultHash: undefined },
    ]);
  });

  it("feeds detectLoop: a conversation stuck on one failing call trips", () => {
    const messages = [{ role: "user", content: "fix it" }];
    for (let i = 0; i < 4; i++) {
      messages.push(
        { role: "assistant", content: null, tool_calls: [{ id: `c${i}`, function: { name: "deploy", arguments: '{"env":"prod"}' } }] } as never,
        { role: "tool", tool_call_id: `c${i}`, content: "Error: permission denied" } as never,
      );
    }
    expect(detectLoop(stepsFromMessages(messages, id, id)).tripped).toBe(true);
  });

  it("ignores non-arrays and malformed entries", () => {
    expect(stepsFromMessages("nope", id, id)).toEqual([]);
    expect(stepsFromMessages([null, 3, { role: "assistant", tool_calls: [{}] }], id, id)).toEqual([]);
  });
});
