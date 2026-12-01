import { describe, expect, it } from "vitest";
import { migrationUrl } from "../../src/db/migration-url";

describe("migrationUrl", () => {
  it("prefers the unpooled connection", () => {
    expect(
      migrationUrl({ DATABASE_URL: "pooled", DATABASE_URL_UNPOOLED: "direct" }),
    ).toBe("direct");
  });

  it("falls back to DATABASE_URL when unpooled is unset or blank", () => {
    expect(migrationUrl({ DATABASE_URL: "pooled" })).toBe("pooled");
    expect(
      migrationUrl({ DATABASE_URL: "pooled", DATABASE_URL_UNPOOLED: "" }),
    ).toBe("pooled");
  });

  it("returns an empty string when neither is set", () => {
    expect(migrationUrl({})).toBe("");
  });
});
