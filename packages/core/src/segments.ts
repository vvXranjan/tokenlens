import { normalizeMessages } from "./frameworks";
import { asMessages, looksLikeError, messageText } from "./messages";

const DOC_TAGS = /<doc\b[^>]*>[\s\S]*?<\/doc>/gi;
const RAG_NAMES = new Set(["rag", "retrieval", "context"]);

export type SegmentType =
  | "system"
  | "tool_schema"
  | "history"
  | "rag_chunk"
  | "tool_output"
  | "retry_error"
  | "reasoning";

export interface PromptSegment {
  type: SegmentType;
  /** Rank of this segment type's first appearance in the prompt (0 = first). */
  position: number;
  estimatedTokens: number;
  /** All text of this type, joined. Callers hash it and then drop it. */
  text: string;
}

/**
 * Rough token estimate: about 4 characters per token for English text and
 * JSON. Only used to split the prompt into shares; the provider's own
 * usage number stays the ground truth for totals.
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function stableJson(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  );
}

/**
 * Splits a chat-completions request into one segment per type:
 * - tool_schema: the `tools` (or legacy `functions`) definitions
 * - system: system and developer messages
 * - tool_output: tool results; retry_error if the result is clearly an error
 * - history: user and assistant turns, including tool-call arguments
 * - rag_chunk: messages named "rag"/"retrieval"/"context" and any
 *   <doc ...>...</doc> blocks (callers mark retrieval explicitly; it is
 *   never guessed from the text)
 */
export function segmentPrompt(
  body: Record<string, unknown>,
  tokenizer: (text: string) => number = estimateTokens,
): PromptSegment[] {
  const parts: { type: SegmentType; text: string }[] = [];

  const tools = body.tools ?? body.functions;
  if (Array.isArray(tools) && tools.length > 0) {
    parts.push({ type: "tool_schema", text: stableJson(tools) });
  }

  for (const m of normalizeMessages(asMessages(body.messages))) {
    let text = messageText(m.content);
    if (typeof m.name === "string" && RAG_NAMES.has(m.name.toLowerCase())) {
      parts.push({ type: "rag_chunk", text });
      continue;
    }
    const docs = text.match(DOC_TAGS);
    if (docs) {
      parts.push({ type: "rag_chunk", text: docs.join("\n") });
      text = text.replace(DOC_TAGS, "").trim();
    }
    switch (m.role) {
      case "system":
      case "developer":
        parts.push({ type: "system", text });
        break;
      case "tool":
      case "function":
        parts.push({ type: looksLikeError(text) ? "retry_error" : "tool_output", text });
        break;
      default: {
        const calls = (m.tool_calls ?? [])
          .map((c) => `${c.function?.name ?? ""}(${c.function?.arguments ?? ""})`)
          .join("\n");
        parts.push({ type: "history", text: [text, calls].filter(Boolean).join("\n") });
      }
    }
  }

  const byType = new Map<SegmentType, string[]>();
  for (const p of parts) {
    if (p.text.length === 0) continue;
    const list = byType.get(p.type) ?? [];
    list.push(p.text);
    byType.set(p.type, list);
  }
  return [...byType.entries()].map(([type, texts], position) => {
    const text = texts.join("\n");
    return { type, position, estimatedTokens: tokenizer(text), text };
  });
}
