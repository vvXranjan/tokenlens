// Incremental parsing of OpenAI-style server-sent events.
// Events are kept as raw strings (terminator included) so the proxy can
// forward them byte-for-byte.

export interface OpenAIUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  prompt_tokens_details?: { cached_tokens?: number } | null;
  completion_tokens_details?: { reasoning_tokens?: number } | null;
}

export interface ObservedToolCall {
  name: string;
  arguments: string;
}

const EVENT_BOUNDARY = /\r?\n\r?\n/g;

/** Splits a buffer into complete events. `rest` is the incomplete tail. */
export function splitSseEvents(buffer: string): { events: string[]; rest: string } {
  const events: string[] = [];
  let start = 0;
  EVENT_BOUNDARY.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = EVENT_BOUNDARY.exec(buffer)) !== null) {
    const end = match.index + match[0].length;
    events.push(buffer.slice(start, end));
    start = end;
  }
  return { events, rest: buffer.slice(start) };
}

/** Joined `data:` payload of one event, or null if it has none. */
export function eventData(rawEvent: string): string | null {
  const lines = rawEvent.split(/\r?\n/).filter((l) => l.startsWith("data:"));
  if (lines.length === 0) return null;
  return lines
    .map((l) => {
      const v = l.slice(5);
      return v.startsWith(" ") ? v.slice(1) : v;
    })
    .join("\n");
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * Usage from a chunk or body. OpenAI puts it at the top level; Groq is
 * described as putting it under x_groq.usage, so both are read.
 */
export function usageOf(value: unknown): OpenAIUsage | undefined {
  if (!isRecord(value)) return undefined;
  if (isRecord(value.usage)) return value.usage as OpenAIUsage;
  if (isRecord(value.x_groq) && isRecord(value.x_groq.usage)) return value.x_groq.usage as OpenAIUsage;
  return undefined;
}

/** The extra final chunk sent when include_usage is on. */
export function isUsageOnlyChunk(chunk: unknown): boolean {
  return isRecord(chunk) && Array.isArray(chunk.choices) && chunk.choices.length === 0 && usageOf(chunk) !== undefined;
}

/**
 * Collects what TokenLens needs from a completion: model, provider usage,
 * time of the first non-empty chunk, and tool calls the model emitted.
 * Works for both streamed chunks and a non-streamed response body.
 */
export class CompletionObserver {
  model: string | undefined;
  usage: OpenAIUsage | undefined;
  firstChunkAt: number | undefined;
  /** Text of choice 0, for the semantic cache. Kept in memory only. */
  content = "";
  finishReason: string | undefined;
  private readonly tools = new Map<string, ObservedToolCall>();

  observeChunk(chunk: unknown, now: number): void {
    if (!isRecord(chunk)) return;
    if (typeof chunk.model === "string") this.model ??= chunk.model;
    const usage = usageOf(chunk);
    if (usage) this.usage = usage;
    if (!Array.isArray(chunk.choices)) return;
    if (chunk.choices.length > 0) this.firstChunkAt ??= now;
    for (const choice of chunk.choices) {
      if (!isRecord(choice)) continue;
      if ((choice.index ?? 0) === 0 && typeof choice.finish_reason === "string") this.finishReason = choice.finish_reason;
      if (!isRecord(choice.delta)) continue;
      if ((choice.index ?? 0) === 0 && typeof choice.delta.content === "string") this.content += choice.delta.content;
      const calls = choice.delta.tool_calls;
      if (!Array.isArray(calls)) continue;
      for (const call of calls) {
        if (!isRecord(call)) continue;
        const key = `${String(choice.index ?? 0)}:${String(call.index ?? 0)}`;
        const fn = isRecord(call.function) ? call.function : {};
        const entry = this.tools.get(key) ?? { name: "", arguments: "" };
        if (typeof fn.name === "string") entry.name += fn.name;
        if (typeof fn.arguments === "string") entry.arguments += fn.arguments;
        this.tools.set(key, entry);
      }
    }
  }

  observeBody(body: unknown): void {
    if (!isRecord(body)) return;
    if (typeof body.model === "string") this.model = body.model;
    const usage = usageOf(body);
    if (usage) this.usage = usage;
    if (!Array.isArray(body.choices)) return;
    body.choices.forEach((choice, ci) => {
      if (!isRecord(choice)) return;
      if (ci === 0 && typeof choice.finish_reason === "string") this.finishReason = choice.finish_reason;
      if (!isRecord(choice.message)) return;
      if (ci === 0 && typeof choice.message.content === "string") this.content = choice.message.content;
      const calls = choice.message.tool_calls;
      if (!Array.isArray(calls)) return;
      calls.forEach((call, ti) => {
        if (!isRecord(call) || !isRecord(call.function)) return;
        this.tools.set(`${ci}:${ti}`, {
          name: typeof call.function.name === "string" ? call.function.name : "",
          arguments:
            typeof call.function.arguments === "string" ? call.function.arguments : "",
        });
      });
    });
  }

  toolCalls(): ObservedToolCall[] {
    return [...this.tools.values()].filter((t) => t.name.length > 0);
  }
}
