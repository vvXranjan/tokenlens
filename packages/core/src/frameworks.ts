import { type ChatMessage, type ChatToolCall, messageText } from "./messages";

/**
 * Some agent frameworks do not use the API's tool-call fields. smolagents
 * (ToolCallingAgent, 1.x) writes each step into the conversation as text:
 *
 *   assistant  "Calling tools:\n[{'id': 'c1', 'type': 'function', 'function': {'name': 'x', 'arguments': {...}}}]"
 *   user       "Observation:\n<tool result>"
 *   user       "Call id: c1\nError:\n<agent error>\nNow let's retry: ..."
 *
 * Without this, a stuck smolagents run looks like plain chat: the loop
 * guard can only notice repeated text, and tool errors count as history.
 * normalizeMessages rewrites exactly these shapes into standard tool_calls
 * and tool messages; anything else passes through unchanged.
 */
const CALLING = /^Calling tools:\s*\n/;
const OBSERVATION = /^Observation:\s*\n/;
const CALL_ID_ERROR = /^Call id: ([^\n]+)\n(Error:\n[\s\S]*)$/;

export function normalizeMessages(messages: ChatMessage[]): ChatMessage[] {
  const out: ChatMessage[] = [];
  let lastIds: string[] = [];
  for (const m of messages) {
    if (m.tool_calls?.length || m.role === "tool") {
      out.push(m);
      continue;
    }
    const text = messageText(m.content);
    if ((m.role === "assistant" || m.role === "tool-call") && CALLING.test(text)) {
      const calls = parseCalls(text.replace(CALLING, ""));
      if (calls) {
        lastIds = calls.map((c) => c.id ?? "");
        out.push({ role: "assistant", content: "", tool_calls: calls });
        continue;
      }
    }
    if ((m.role === "user" || m.role === "tool-response") && lastIds.length > 0) {
      const err = CALL_ID_ERROR.exec(text);
      if (err) {
        out.push({ role: "tool", tool_call_id: err[1]!.trim(), content: err[2] });
        continue;
      }
      if (OBSERVATION.test(text)) {
        const result = text.replace(OBSERVATION, "");
        // One observation answers the whole batch of calls before it.
        for (const id of lastIds) out.push({ role: "tool", tool_call_id: id, content: result });
        lastIds = [];
        continue;
      }
    }
    out.push(m);
  }
  return out;
}

function parseCalls(source: string): ChatToolCall[] | null {
  let value: unknown;
  try {
    value = parsePythonLiteral(source.trim());
  } catch {
    return null;
  }
  if (!Array.isArray(value) || value.length === 0) return null;
  const calls: ChatToolCall[] = [];
  for (const [i, raw] of value.entries()) {
    if (typeof raw !== "object" || raw === null) return null;
    const c = raw as { id?: unknown; function?: { name?: unknown; arguments?: unknown } };
    const name = c.function?.name;
    if (typeof name !== "string") return null;
    const args = c.function?.arguments;
    calls.push({
      id: typeof c.id === "string" ? c.id : `call_${i}`,
      function: { name, arguments: typeof args === "string" ? args : JSON.stringify(args ?? {}) },
    });
  }
  return calls;
}

/**
 * Parses the subset of Python literal syntax that `str()` of dicts and
 * lists produces: dicts, lists, tuples, quoted strings with escapes,
 * numbers, True, False, None. Throws on anything else (no evaluation).
 */
export function parsePythonLiteral(src: string): unknown {
  let i = 0;
  const ws = () => {
    while (i < src.length && /\s/.test(src[i]!)) i++;
  };
  const fail = (what: string): never => {
    throw new Error(`python literal: ${what} at ${i}`);
  };
  const value = (): unknown => {
    ws();
    const ch = src[i];
    if (ch === "{") return container("}", true);
    if (ch === "[") return container("]", false);
    if (ch === "(") return container(")", false);
    if (ch === "'" || ch === '"') return str();
    const word = /^(True|False|None|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(src.slice(i));
    if (!word) return fail("unexpected token");
    i += word[0].length;
    return word[0] === "True" ? true : word[0] === "False" ? false : word[0] === "None" ? null : Number(word[0]);
  };
  const container = (close: string, isDict: boolean): unknown => {
    i++;
    const list: unknown[] = [];
    const dict: Record<string, unknown> = {};
    for (;;) {
      ws();
      if (src[i] === close) {
        i++;
        return isDict ? dict : list;
      }
      const v = value();
      if (isDict) {
        ws();
        if (src[i] !== ":") fail("expected ':'");
        i++;
        dict[String(v)] = value();
      } else list.push(v);
      ws();
      if (src[i] === ",") i++;
      else if (src[i] !== close) fail(`expected ',' or '${close}'`);
    }
  };
  const ESC: Record<string, string> = { n: "\n", t: "\t", r: "\r", "\\": "\\", "'": "'", '"': '"', "0": "\0" };
  const str = (): string => {
    const q = src[i++];
    let s = "";
    while (i < src.length && src[i] !== q) {
      if (src[i] === "\\") {
        const n = src[i + 1]!;
        if (n === "x" || n === "u") {
          const len = n === "x" ? 2 : 4;
          s += String.fromCharCode(parseInt(src.slice(i + 2, i + 2 + len), 16));
          i += 2 + len;
        } else {
          s += ESC[n] ?? n;
          i += 2;
        }
      } else s += src[i++];
    }
    if (src[i] !== q) fail("unterminated string");
    i++;
    return s;
  };
  const result = value();
  ws();
  if (i !== src.length) fail("trailing text");
  return result;
}
