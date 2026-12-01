import { describe, expect, it } from "vitest";
import {
  type CacheRequestInput,
  type PromptFindings,
  analyzeCacheRun,
  analyzePromptPrefix,
  volatileKinds,
} from "../src/cache";

const h = (s: string) => `h:${s}`;
const tool = (name: string, description = "x") => ({ type: "function", function: { name, description } });

describe("volatileKinds", () => {
  it("finds values that change per request", () => {
    expect(volatileKinds("Current time: 2026-12-01T14:05:00Z")).toEqual(["timestamp"]);
    expect(volatileKinds("Today is 2026-12-01.")).toEqual(["date"]);
    expect(volatileKinds("request 6f1c2a3b-1234-4abc-9def-0123456789ab")).toEqual(["uuid"]);
    expect(volatileKinds("ts=1764590400123")).toEqual(["epoch"]);
    expect(volatileKinds("trace a3f9c2e1b7d4058f6a2c9e1b")).toEqual(["random_id"]);
  });

  it("ignores ordinary static text", () => {
    expect(volatileKinds("You are a helpful agent. Use at most 3 tools. Version 2.")).toEqual([]);
    expect(volatileKinds("Answer in 10:30 words")).toEqual([]);
  });
});

describe("analyzePromptPrefix", () => {
  it("flags a timestamp in the system prompt and hashes tool order and set", () => {
    const f = analyzePromptPrefix(
      {
        tools: [tool("b"), tool("a")],
        messages: [
          { role: "system", content: "Now: 2026-12-01 14:05. Be brief." },
          { role: "user", content: "Request id 6f1c2a3b-1234-4abc-9def-0123456789ab" },
        ],
      },
      h,
    );
    expect(f).toEqual({
      version: 1,
      toolsOrderHash: "h:b\na",
      toolsSetHash: "h:a\nb",
      volatile: [{ where: "system", kinds: ["timestamp"] }],
      systemNotFirst: false,
    });
  });

  it("does not flag volatile values in the user's message (they belong there)", () => {
    const f = analyzePromptPrefix({ messages: [{ role: "user", content: "at 2026-12-01T10:00" }] }, h);
    expect(f.volatile).toEqual([]);
  });

  it("detects instructions placed after the conversation", () => {
    const f = analyzePromptPrefix(
      { messages: [{ role: "user", content: "hi" }, { role: "system", content: "rules" }] },
      h,
    );
    expect(f.systemNotFirst).toBe(true);
  });

  it("flags volatile tool descriptions", () => {
    const f = analyzePromptPrefix({ tools: [tool("s", "Data as of 2026-12-01")] }, h);
    expect(f.volatile).toEqual([{ where: "tools", kinds: ["date"] }]);
  });
});

const findings = (p: Partial<PromptFindings> = {}): PromptFindings => ({
  version: 1,
  toolsOrderHash: "o1",
  toolsSetHash: "s1",
  volatile: [],
  systemNotFirst: false,
  ...p,
});
const req = (p: Partial<CacheRequestInput> = {}): CacheRequestInput => ({
  providerInputTokens: 2000,
  providerCachedInputTokens: 1536,
  findings: findings(),
  systemHash: "sys",
  toolSchemaHash: "tools",
  ...p,
});

describe("analyzeCacheRun", () => {
  it("reports the provider's hit rate and no issues for a stable run", () => {
    const r = analyzeCacheRun([req({ providerCachedInputTokens: 0 }), req(), req()]);
    expect(r.hitRate).toBeCloseTo(3072 / 6000);
    expect(r.issues).toEqual([]);
    expect(r.measuredRequests).toBe(3);
  });

  it("explains misses from a changing system prompt and reordered tools", () => {
    const r = analyzeCacheRun([
      req({ providerCachedInputTokens: 0, findings: findings({ volatile: [{ where: "system", kinds: ["timestamp"] }] }) }),
      req({
        providerCachedInputTokens: 0,
        systemHash: "sys2",
        findings: findings({ toolsOrderHash: "o2", volatile: [{ where: "system", kinds: ["timestamp"] }] }),
      }),
    ]);
    expect(r.issues.map((i) => [i.kind, i.requests])).toEqual([
      ["volatile_in_prefix", 2],
      ["system_changed", 1],
      ["tools_reordered", 1],
    ]);
    expect(r.issues[0]!.detail).toBe("Found timestamp in system.");
  });

  it("separates a changed tool set from a reorder", () => {
    const r = analyzeCacheRun([req(), req({ findings: findings({ toolsSetHash: "s2", toolsOrderHash: "o2" }) })]);
    expect(r.issues.map((i) => i.kind)).toEqual(["tools_changed"]);
  });

  it("flags an unexplained miss only when the prefix matched and was long enough", () => {
    expect(analyzeCacheRun([req(), req({ providerCachedInputTokens: 0 })]).issues.map((i) => i.kind)).toEqual(["unexplained_miss"]);
    const short = analyzeCacheRun([req({ providerInputTokens: 500 }), req({ providerInputTokens: 600, providerCachedInputTokens: 0 })]);
    expect(short.issues.map((i) => i.kind)).toEqual(["below_minimum"]);
  });

  it("uses the configured minimum", () => {
    const r = analyzeCacheRun([req({ providerInputTokens: 1500 })], 2048);
    expect(r.issues.map((i) => i.kind)).toEqual(["below_minimum"]);
  });

  it("returns a null hit rate when nothing was measured", () => {
    expect(analyzeCacheRun([req({ providerInputTokens: null, providerCachedInputTokens: null })]).hitRate).toBeNull();
  });
});
