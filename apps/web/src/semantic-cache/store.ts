import type { CachedCompletion } from "@tokenlens/core";
import { and, cosineDistance, eq, gt, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { SEMANTIC_CACHE_DIMENSIONS, semanticCacheEntries } from "../db/schema";

export interface CacheMatch {
  id: string;
  similarity: number;
  entry: CachedCompletion;
}

/** Nearest live entry in the partition (cosine), or null. The caller applies the threshold. */
export async function lookupNearest(partitionHash: string, embedding: number[]): Promise<CacheMatch | null> {
  const distance = cosineDistance(semanticCacheEntries.embedding, embedding);
  const [row] = await getDb()
    .select({
      id: semanticCacheEntries.id,
      model: semanticCacheEntries.model,
      content: semanticCacheEntries.content,
      finishReason: semanticCacheEntries.finishReason,
      similarity: sql<number>`1 - (${distance})`.mapWith(Number),
    })
    .from(semanticCacheEntries)
    .where(and(eq(semanticCacheEntries.partitionHash, partitionHash), gt(semanticCacheEntries.expiresAt, sql`now()`)))
    .orderBy(distance)
    .limit(1);
  return row
    ? { id: row.id, similarity: row.similarity, entry: { model: row.model, content: row.content, finishReason: row.finishReason } }
    : null;
}

export async function recordHit(id: string): Promise<void> {
  await getDb()
    .update(semanticCacheEntries)
    .set({ hits: sql`${semanticCacheEntries.hits} + 1` })
    .where(eq(semanticCacheEntries.id, id));
}

export async function saveEntry(
  partitionHash: string,
  embedding: number[],
  entry: CachedCompletion,
  ttlHours: number,
): Promise<void> {
  await getDb().insert(semanticCacheEntries).values({
    partitionHash,
    embedding,
    ...entry,
    expiresAt: new Date(Date.now() + ttlHours * 3_600_000),
  });
}

/**
 * Embeds with the caller's own key. This is an extra paid provider call
 * per eligible request; its usage is returned so the proxy adds its cost
 * to the request (priced only if the embedding model is in pricing.ts).
 */
export async function embedWithCallerKey(
  text: string,
  authorization: string,
  opts: { baseUrl: string; model: string; timeoutMs: number; fetchImpl?: typeof fetch },
): Promise<{ embedding: number[]; model: string; tokens: number | null }> {
  const res = await (opts.fetchImpl ?? fetch)(`${opts.baseUrl.replace(/\/+$/, "")}/embeddings`, {
    method: "POST",
    headers: { authorization, "content-type": "application/json" },
    body: JSON.stringify({ model: opts.model, input: text }),
    signal: AbortSignal.timeout(opts.timeoutMs),
  });
  if (!res.ok) throw new Error(`embeddings returned HTTP ${res.status}`);
  const json = (await res.json()) as { data?: { embedding?: unknown }[]; usage?: { prompt_tokens?: unknown } };
  const vec = json.data?.[0]?.embedding;
  if (!Array.isArray(vec) || vec.length !== SEMANTIC_CACHE_DIMENSIONS || !vec.every((v) => typeof v === "number")) {
    throw new Error(`expected a ${SEMANTIC_CACHE_DIMENSIONS}-dimension embedding`);
  }
  const tokens = typeof json.usage?.prompt_tokens === "number" ? json.usage.prompt_tokens : null;
  return { embedding: vec as number[], model: opts.model, tokens };
}
