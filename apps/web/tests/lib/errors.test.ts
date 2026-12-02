import { describe, expect, it } from "vitest";
import { describeError } from "../../src/lib/errors";

describe("describeError", () => {
  it("adds the driver's reason and code from a wrapped error", () => {
    const cause = Object.assign(new Error("getaddrinfo ENOTFOUND db.example"), { code: "ENOTFOUND" });
    const wrapped = new Error('Failed query: select 1\nparams: secret-param', { cause });
    const text = describeError(wrapped);
    expect(text).toContain("cause: ENOTFOUND getaddrinfo ENOTFOUND db.example");
    expect(text).not.toContain("secret-param");
  });

  it("handles plain errors and non-errors", () => {
    expect(describeError(new Error("boom"))).toBe("boom");
    expect(describeError("x")).toBe("x");
  });
});
