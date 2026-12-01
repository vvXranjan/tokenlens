import { describe, expect, it, vi } from "vitest";

describe("getDb", () => {
  it("throws a clear error when DATABASE_URL is not set", async () => {
    vi.resetModules();
    delete process.env.DATABASE_URL;
    const { getDb } = await import("../../src/db/client");
    expect(() => getDb()).toThrow("DATABASE_URL is not set");
  });

  it("creates the pool with channel binding enabled", async () => {
    vi.resetModules();
    const calls: unknown[] = [];
    vi.doMock("pg", () => ({
      Pool: class {
        constructor(config: unknown) {
          calls.push(config);
        }
      },
    }));
    process.env.DATABASE_URL = "postgresql://u:p@localhost:5432/db";
    const { getDb } = await import("../../src/db/client");
    getDb();
    expect(calls).toEqual([
      { connectionString: "postgresql://u:p@localhost:5432/db", enableChannelBinding: true },
    ]);
    vi.doUnmock("pg");
    delete process.env.DATABASE_URL;
  });
});
