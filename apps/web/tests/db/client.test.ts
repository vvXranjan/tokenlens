import { describe, expect, it, vi } from "vitest";

describe("getDb", () => {
  it("throws a clear error when DATABASE_URL is not set", async () => {
    vi.resetModules();
    delete process.env.DATABASE_URL;
    const { getDb } = await import("../../src/db/client");
    expect(() => getDb()).toThrow("DATABASE_URL is not set");
  });
});
