import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { setDbForTesting } from "../../src/db/client";
import { semanticCacheEntries } from "../../src/db/schema";
import { lookupNearest, recordHit, saveEntry } from "../../src/semantic-cache/store";
import { freshDb } from "./pglite";

let db: Awaited<ReturnType<typeof freshDb>>["db"];
beforeEach(async () => {
  ({ db } = await freshDb());
});
afterAll(() => setDbForTesting(undefined));

/** 1536-dim unit-ish vector pointing mostly along axis `i`, nudged by `j`. */
function vec(i: number, nudge = 0): number[] {
  const v = new Array(1536).fill(0);
  v[i] = 1;
  if (nudge) v[(i + 1) % 1536] = nudge;
  return v;
}
const entry = { model: "m", content: "answer", finishReason: "stop" };

describe("semantic cache store on real Postgres + pgvector", () => {
  it("finds the nearest live entry in the same partition with cosine similarity", async () => {
    await saveEntry("p1", vec(0), { ...entry, content: "zero" }, 24);
    await saveEntry("p1", vec(5), { ...entry, content: "five" }, 24);
    const m = await lookupNearest("p1", vec(0, 0.1));
    expect(m?.entry.content).toBe("zero");
    expect(m!.similarity).toBeGreaterThan(0.99);
    expect(m!.similarity).toBeLessThanOrEqual(1);
  });

  it("never matches across partitions", async () => {
    await saveEntry("p1", vec(0), entry, 24);
    expect(await lookupNearest("p2", vec(0))).toBeNull();
  });

  it("ignores expired entries", async () => {
    await saveEntry("p1", vec(0), entry, -1);
    expect(await lookupNearest("p1", vec(0))).toBeNull();
  });

  it("counts hits", async () => {
    await saveEntry("p1", vec(0), entry, 24);
    const m = (await lookupNearest("p1", vec(0)))!;
    await recordHit(m.id);
    await recordHit(m.id);
    const [row] = await db.select().from(semanticCacheEntries);
    expect(row!.hits).toBe(2);
  });
});
