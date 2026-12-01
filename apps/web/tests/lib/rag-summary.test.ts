import { describe, expect, it } from "vitest";
import { summarizeRag } from "../../src/lib/rag-summary";

const row = (chunks: [boolean, number][], sentences = 2, flagged = 1) => ({
  version: 1,
  chunks: chunks.map(([used, t], i) => ({ index: i, id: null, used, bestSupport: used ? 0.8 : 0.1, estimatedTokens: t })),
  usedChunks: chunks.filter(([u]) => u).length,
  answerSentences: sentences,
  passSentences: sentences - flagged,
  flagSentences: flagged,
});

describe("summarizeRag", () => {
  it("adds up chunks, unused tokens and flagged sentences", () => {
    expect(summarizeRag([row([[true, 100], [false, 300]]), row([[false, 50]], 3, 0), { junk: 1 }])).toEqual({
      requests: 2,
      chunks: 3,
      unusedChunks: 2,
      unusedTokens: 350,
      chunkTokens: 450,
      sentences: 5,
      flaggedSentences: 1,
    });
  });
});
