import { asMessages, messageText } from "./messages";

/**
 * RAG checks without an LLM judge. Callers mark retrieved context by
 * sending it in a message named "rag" or "retrieval", or by wrapping
 * chunks in <doc id="...">...</doc> tags anywhere in the prompt. The
 * answer is compared to each chunk by content-word overlap:
 *
 * - a chunk is "used" if some answer sentence draws on it,
 * - an answer sentence is PASS if one chunk supports it, else FLAG.
 *
 * This is lexical attribution: it misses paraphrased support and can be
 * fooled by shared boilerplate, so it is a cheap screen, not a verdict.
 */

export interface RetrievedChunk {
  id: string | null;
  text: string;
}

const DOC_TAG = /<doc(?:\s+id=["']?([^"'>\s]+)["']?)?[^>]*>([\s\S]*?)<\/doc>/gi;
const RAG_NAMES = new Set(["rag", "retrieval", "context"]);

export function extractChunks(body: Record<string, unknown>): RetrievedChunk[] {
  const chunks: RetrievedChunk[] = [];
  for (const m of asMessages(body.messages)) {
    const text = messageText(m.content);
    const tagged = [...text.matchAll(DOC_TAG)].map((x) => ({ id: x[1] ?? null, text: (x[2] ?? "").trim() }));
    if (tagged.length > 0) chunks.push(...tagged.filter((c) => c.text.length > 0));
    else if (typeof m.name === "string" && RAG_NAMES.has(m.name.toLowerCase()) && text.trim()) {
      chunks.push({ id: null, text: text.trim() });
    }
  }
  return chunks;
}

const STOP = new Set(
  "a an and are as at be been but by can could did do does for from had has have he her his how i if in into is it its may might more most no not of on or our she should so some such than that the their them then there these they this those to too us was we were what when where which who why will with would you your about also any each just only other over same very".split(
    " ",
  ),
);

export function contentWords(text: string): Set<string> {
  const words = text.toLowerCase().normalize("NFKC").match(/[\p{L}\p{N}][\p{L}\p{N}'.-]*/gu) ?? [];
  return new Set(words.map((w) => w.replace(/[.'-]+$/, "")).filter((w) => w.length > 1 && !STOP.has(w)));
}

export function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => contentWords(s).size >= 3);
}

/** Share of the sentence's content words found in the chunk. */
export function support(sentence: Set<string>, chunk: Set<string>): number {
  if (sentence.size === 0) return 0;
  let shared = 0;
  for (const w of sentence) if (chunk.has(w)) shared++;
  return shared / sentence.size;
}

export interface RagThresholds {
  /** A sentence this well covered by a chunk counts as using it. */
  useThreshold: number;
  /** A sentence this well covered by its best chunk is PASS. */
  passThreshold: number;
}

export const DEFAULT_RAG_THRESHOLDS: RagThresholds = { useThreshold: 0.5, passThreshold: 0.6 };

export interface RagChunkResult {
  index: number;
  id: string | null;
  used: boolean;
  /** Best coverage of any answer sentence by this chunk, 0..1. */
  bestSupport: number;
}

export interface RagReport {
  chunks: RagChunkResult[];
  usedChunks: number;
  answerSentences: number;
  passSentences: number;
  flagSentences: number;
}

export function evaluateRag(
  chunks: RetrievedChunk[],
  answer: string,
  t: RagThresholds = DEFAULT_RAG_THRESHOLDS,
): RagReport {
  const chunkWords = chunks.map((c) => contentWords(c.text));
  const sentences = splitSentences(answer).map(contentWords);
  const best = chunks.map(() => 0);
  let pass = 0;
  for (const s of sentences) {
    let top = 0;
    chunkWords.forEach((cw, i) => {
      const v = support(s, cw);
      best[i] = Math.max(best[i]!, v);
      top = Math.max(top, v);
    });
    if (top >= t.passThreshold) pass++;
  }
  const results = chunks.map((c, i) => ({
    index: i,
    id: c.id,
    used: best[i]! >= t.useThreshold,
    bestSupport: Math.round(best[i]! * 1000) / 1000,
  }));
  return {
    chunks: results,
    usedChunks: results.filter((r) => r.used).length,
    answerSentences: sentences.length,
    passSentences: pass,
    flagSentences: sentences.length - pass,
  };
}
