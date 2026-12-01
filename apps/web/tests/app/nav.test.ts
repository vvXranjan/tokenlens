import { describe, expect, it } from "vitest";
import { isActive } from "../../app/nav";

describe("isActive", () => {
  it("highlights Overview for the home page and run pages", () => {
    expect(isActive("/", "/")).toBe(true);
    expect(isActive("/runs/abc", "/")).toBe(true);
    expect(isActive("/incidents", "/")).toBe(false);
  });

  it("matches a section and its sub-pages only", () => {
    expect(isActive("/rag", "/rag")).toBe(true);
    expect(isActive("/rag/x", "/rag")).toBe(true);
    expect(isActive("/ragged", "/rag")).toBe(false);
  });
});
