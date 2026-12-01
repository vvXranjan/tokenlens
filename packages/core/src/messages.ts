/**
 * Helpers for OpenAI-style chat messages. The full conversation arrives
 * with every request, so the proxy can analyze an agent's history without
 * storing it.
 */

export interface ChatToolCall {
  id?: string;
  function?: { name?: string; arguments?: string };
}

export interface ChatMessage {
  role?: string;
  content?: unknown;
  name?: string;
  tool_calls?: ChatToolCall[];
  tool_call_id?: string;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Text of a message's content: a string, or the text parts of an array. */
export function messageText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) =>
      isRecord(part) && typeof part.text === "string" ? part.text : "",
    )
    .filter((t) => t.length > 0)
    .join("\n");
}

/** Keeps only entries shaped like chat messages. */
export function asMessages(value: unknown): ChatMessage[] {
  return Array.isArray(value) ? value.filter(isRecord) as ChatMessage[] : [];
}

/**
 * Tool output that is clearly an error. Strict on purpose: a false
 * "error" label inflates the waste report, so only unambiguous shapes count.
 */
export function looksLikeError(text: string): boolean {
  const t = text.trimStart();
  if (/^(error|exception|traceback)\b/i.test(t)) return true;
  if (t.includes("Traceback (most recent call last)")) return true;
  try {
    const parsed: unknown = JSON.parse(t);
    return isRecord(parsed) && parsed.error !== undefined && parsed.error !== null && parsed.error !== false;
  } catch {
    return false;
  }
}
