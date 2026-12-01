import { describe, expect, it } from "vitest";
import { cacheForRun } from "../../src/lib/run-cache";

describe("cacheForRun", () => {
  it("pairs stored findings with segment hashes", () => {
    const f = (order: string) => ({ version: 1, toolsOrderHash: order, toolsSetHash: "set", volatile: [], systemNotFirst: false });
    const r = cacheForRun(
      [
        { id: "a", providerInputTokens: 3000, providerCachedInputTokens: 0, promptFindings: f("o1") },
        { id: "b", providerInputTokens: 3000, providerCachedInputTokens: 0, promptFindings: f("o2") },
      ],
      [
        { requestId: "a", segmentType: "system", contentHash: "S1" },
        { requestId: "b", segmentType: "system", contentHash: "S2" },
      ],
    );
    expect(r.issues.map((i) => i.kind)).toEqual(["system_changed", "tools_reordered"]);
    expect(r.hitRate).toBe(0);
  });

  it("ignores findings it does not recognise", () => {
    const r = cacheForRun([{ id: "a", providerInputTokens: 10, providerCachedInputTokens: 0, promptFindings: { junk: true } }], []);
    expect(r.measuredRequests).toBe(1);
  });
});
