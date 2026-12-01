import { asMessages, messageText } from "./messages";

/**
 * Which requests the semantic cache may answer. Strict on purpose: a
 * wrong cached answer is worse than a paid call, so anything with tools,
 * per-user data, sampling options that expect variety, or a long query is
 * never cached.
 */
export type Eligibility =
  | {
      eligible: true;
      /** Exact-match part of the key: model + everything before the last user message. */
      partitionInput: string;
      /** The text that is embedded and compared. */
      queryText: string;
    }
  | { eligible: false; reason: string };

const MAX_QUERY_CHARS = 2000;

export function semanticCacheEligibility(body: Record<string, unknown>): Eligibility {
  const no = (reason: string): Eligibility => ({ eligible: false, reason });
  if (typeof body.model !== "string") return no("no model");
  if ((Array.isArray(body.tools) && body.tools.length > 0) || (Array.isArray(body.functions) && body.functions.length > 0)) {
    return no("tools offered");
  }
  if (body.user !== undefined) return no("per-user request");
  if (body.n !== undefined && body.n !== 1) return no("multiple choices requested");
  if (body.logprobs) return no("logprobs requested");

  const messages = asMessages(body.messages);
  const last = messages[messages.length - 1];
  if (!last || last.role !== "user") return no("last message is not from the user");
  if (messages.some((m) => m.role === "tool" || m.role === "function" || (m.tool_calls?.length ?? 0) > 0)) {
    return no("conversation contains tool calls");
  }
  if (Array.isArray(last.content) && last.content.some((p) => typeof p === "object" && p !== null && (p as { type?: unknown }).type !== "text")) {
    return no("non-text content");
  }
  const queryText = messageText(last.content).trim();
  if (queryText.length === 0) return no("empty query");
  if (queryText.length > MAX_QUERY_CHARS) return no("query too long");

  const context = messages.slice(0, -1).map((m) => ({ role: m.role, content: messageText(m.content) }));
  const sampling = { temperature: body.temperature ?? null, top_p: body.top_p ?? null, response_format: body.response_format ?? null };
  return {
    eligible: true,
    partitionInput: JSON.stringify({ model: body.model, context, sampling }),
    queryText,
  };
}

export interface CachedCompletion {
  model: string;
  content: string;
  finishReason: string;
}

/** A response worth caching: a finished plain-text answer. */
export function isCacheableCompletion(c: { content: string; finishReason: string | undefined; toolCalls: number }): boolean {
  return c.toolCalls === 0 && c.finishReason === "stop" && c.content.trim().length > 0;
}

/** OpenAI-shaped body for a cache hit. Usage is zero: nothing was generated. */
export function cachedCompletionBody(entry: CachedCompletion, id: string, createdSec: number) {
  return {
    id,
    object: "chat.completion",
    created: createdSec,
    model: entry.model,
    choices: [{ index: 0, message: { role: "assistant", content: entry.content }, finish_reason: entry.finishReason }],
    usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
  };
}

/** The same hit as an SSE stream, ending with [DONE]. */
export function cachedCompletionStream(entry: CachedCompletion, id: string, createdSec: number, includeUsage: boolean): string {
  const base = { id, object: "chat.completion.chunk", created: createdSec, model: entry.model };
  const chunks: unknown[] = [
    { ...base, choices: [{ index: 0, delta: { role: "assistant", content: entry.content }, finish_reason: null }] },
    { ...base, choices: [{ index: 0, delta: {}, finish_reason: entry.finishReason }] },
  ];
  if (includeUsage) chunks.push({ ...base, choices: [], usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 } });
  return chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n";
}
