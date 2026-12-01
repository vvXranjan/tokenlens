import { describe, expect, it } from "vitest";
import { canonicalJson, normalizedArgsHash, promptHash } from "../../src/proxy/hash";

describe("canonicalJson", () => {
  it("sorts keys at every level and drops undefined", () => {
    expect(canonicalJson({ b: 1, a: { d: [{ z: 1, y: 2 }], c: undefined } })).toBe(
      '{"a":{"d":[{"y":2,"z":1}]},"b":1}',
    );
  });
});

describe("normalizedArgsHash", () => {
  it("matches the same arguments regardless of key order and spacing", () => {
    expect(normalizedArgsHash('{"a":1,"b":2}')).toBe(normalizedArgsHash('{ "b": 2, "a": 1 }'));
  });

  it("differs when values differ", () => {
    expect(normalizedArgsHash('{"a":1}')).not.toBe(normalizedArgsHash('{"a":2}'));
  });

  it("hashes invalid JSON as trimmed text", () => {
    expect(normalizedArgsHash(" not json ")).toBe(normalizedArgsHash("not json"));
  });
});

describe("promptHash", () => {
  it("ignores unrelated fields but changes with messages or tools", () => {
    const base = { model: "m", messages: [{ role: "user", content: "hi" }] };
    expect(promptHash({ ...base, temperature: 0.2 })).toBe(promptHash(base));
    expect(promptHash({ ...base, tools: [{ type: "function" }] })).not.toBe(promptHash(base));
  });
});
