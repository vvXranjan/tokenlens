/** Summaries of stored requests.rag_findings rows (written by the proxy). */

export interface StoredRagChunk {
  index: number;
  id: string | null;
  used: boolean;
  bestSupport: number;
  estimatedTokens: number;
}

export interface StoredRagFindings {
  version: 1;
  chunks: StoredRagChunk[];
  usedChunks: number;
  answerSentences: number;
  passSentences: number;
  flagSentences: number;
}

export function asRagFindings(v: unknown): StoredRagFindings | null {
  if (!v || typeof v !== "object") return null;
  const r = v as Record<string, unknown>;
  return r.version === 1 && Array.isArray(r.chunks) ? (v as StoredRagFindings) : null;
}

export interface RagSummary {
  requests: number;
  chunks: number;
  unusedChunks: number;
  /** Estimated prompt tokens spent on chunks the answer did not use. */
  unusedTokens: number;
  chunkTokens: number;
  sentences: number;
  flaggedSentences: number;
}

export function summarizeRag(rows: unknown[]): RagSummary {
  const s: RagSummary = { requests: 0, chunks: 0, unusedChunks: 0, unusedTokens: 0, chunkTokens: 0, sentences: 0, flaggedSentences: 0 };
  for (const raw of rows) {
    const f = asRagFindings(raw);
    if (!f) continue;
    s.requests++;
    s.sentences += f.answerSentences;
    s.flaggedSentences += f.flagSentences;
    for (const c of f.chunks) {
      s.chunks++;
      s.chunkTokens += c.estimatedTokens ?? 0;
      if (!c.used) {
        s.unusedChunks++;
        s.unusedTokens += c.estimatedTokens ?? 0;
      }
    }
  }
  return s;
}
