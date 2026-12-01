import { type CacheReport, type PromptFindings, analyzeCacheRun } from "@tokenlens/core";

interface StoredRequest {
  id: string;
  providerInputTokens: number | null;
  providerCachedInputTokens: number | null;
  promptFindings: unknown;
}
interface StoredSegment {
  requestId: string;
  segmentType: string;
  contentHash: string | null;
}

// From the OpenAI prompt caching guide: 1,024 tokens for recent models,
// up to 2,048 for some older ones. Verify for the models you use.
const MIN_CACHEABLE_TOKENS = Number(process.env.MIN_CACHEABLE_PREFIX_TOKENS) || 1024;

function asFindings(v: unknown): PromptFindings | null {
  return v && typeof v === "object" && (v as { version?: unknown }).version === 1 ? (v as PromptFindings) : null;
}

/** Prompt-cache report for one run from stored rows. */
export function cacheForRun(reqs: StoredRequest[], segs: StoredSegment[]): CacheReport {
  const hashOf = (requestId: string, type: string) =>
    segs.find((s) => s.requestId === requestId && s.segmentType === type)?.contentHash ?? null;
  return analyzeCacheRun(
    reqs.map((r) => ({
      providerInputTokens: r.providerInputTokens,
      providerCachedInputTokens: r.providerCachedInputTokens,
      findings: asFindings(r.promptFindings),
      systemHash: hashOf(r.id, "system"),
      toolSchemaHash: hashOf(r.id, "tool_schema"),
    })),
    MIN_CACHEABLE_TOKENS,
  );
}
