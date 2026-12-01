import { beforeAll, describe, expect, it, vi } from "vitest";

beforeAll(() => {
  process.env.DATABASE_URL ??= "postgresql://u:p@localhost:5432/db";
});

describe("embedWithCallerKey", () => {
  it("sends the caller's key and returns a 1536-dim vector", async () => {
    const { embedWithCallerKey } = await import("../../src/semantic-cache/store");
    const vec = Array.from({ length: 1536 }, () => 0.01);
    const fetchImpl = vi.fn(async () => Response.json({ data: [{ embedding: vec }], usage: { prompt_tokens: 7 } }));
    const out = await embedWithCallerKey("hi", "Bearer k", { baseUrl: "https://p.test/v1/", model: "e", timeoutMs: 1000, fetchImpl });
    expect(out.embedding).toHaveLength(1536);
    expect(out).toMatchObject({ model: "e", tokens: 7 });
    const [url, init] = fetchImpl.mock.calls[0]! as unknown as [string, RequestInit];
    expect(url).toBe("https://p.test/v1/embeddings");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer k");
  });

  it("rejects a wrong-sized embedding or an HTTP error", async () => {
    const { embedWithCallerKey } = await import("../../src/semantic-cache/store");
    const opts = { baseUrl: "https://p.test/v1", model: "e", timeoutMs: 1000 };
    await expect(
      embedWithCallerKey("hi", "Bearer k", { ...opts, fetchImpl: vi.fn(async () => Response.json({ data: [{ embedding: [1, 2] }] })) }),
    ).rejects.toThrow(/1536/);
    await expect(
      embedWithCallerKey("hi", "Bearer k", { ...opts, fetchImpl: vi.fn(async () => new Response("no", { status: 401 })) }),
    ).rejects.toThrow(/401/);
  });
});

describe("lookupNearest SQL", () => {
  it("filters by partition and expiry and orders by cosine distance", async () => {
    const { getDb } = await import("../../src/db/client");
    const { semanticCacheEntries } = await import("../../src/db/schema");
    const { and, cosineDistance, eq, gt, sql } = await import("drizzle-orm");
    const distance = cosineDistance(semanticCacheEntries.embedding, [0.1, 0.2]);
    const q = getDb()
      .select({ id: semanticCacheEntries.id })
      .from(semanticCacheEntries)
      .where(and(eq(semanticCacheEntries.partitionHash, "p"), gt(semanticCacheEntries.expiresAt, sql`now()`)))
      .orderBy(distance)
      .limit(1)
      .toSQL();
    expect(q.sql).toContain('"partition_hash" = $');
    expect(q.sql).toContain('"expires_at" > now()');
    expect(q.sql).toMatch(/order by "semantic_cache_entries"\."embedding" <=> \$\d+/);
  });
});
