import type { AgentStep } from "./loop";
import { normalizeMessages } from "./frameworks";
import { asMessages, messageText } from "./messages";

/**
 * Turns a conversation into loop-detector steps. Each tool call becomes a
 * step with its result matched by tool_call_id; assistant text without
 * tool calls becomes a text step. `hash` keeps args and results out of
 * the step itself.
 */
export function stepsFromMessages(
  messagesValue: unknown,
  hashArgs: (args: string) => string,
  hashText: (text: string) => string,
): AgentStep[] {
  const messages = normalizeMessages(asMessages(messagesValue));
  const results = new Map<string, string>();
  for (const m of messages) {
    if (m.role === "tool" && typeof m.tool_call_id === "string") {
      results.set(m.tool_call_id, hashText(messageText(m.content)));
    }
  }

  const steps: AgentStep[] = [];
  for (const m of messages) {
    if (m.role !== "assistant") continue;
    const calls = Array.isArray(m.tool_calls) ? m.tool_calls : [];
    const text = messageText(m.content).trim();
    if (calls.length === 0) {
      if (text.length > 0) steps.push({ output: text });
      continue;
    }
    for (const call of calls) {
      const name = call.function?.name;
      if (typeof name !== "string" || name.length === 0) continue;
      steps.push({
        toolName: name,
        argsHash: hashArgs(call.function?.arguments ?? ""),
        resultHash: call.id ? results.get(call.id) : undefined,
      });
    }
  }
  return steps;
}
