import { describe, expect, it } from "vitest";
import { checkBasicAuth, isDemoReadOnly } from "../../src/lib/auth";

const basic = (user: string, pass: string) => `Basic ${Buffer.from(`${user}:${pass}`).toString("base64")}`;

describe("checkBasicAuth", () => {
  it("accepts the right password with any username", () => {
    expect(checkBasicAuth(basic("vaibhav", "s3cret"), "s3cret", "production")).toEqual({ ok: true, user: "vaibhav" });
    expect(checkBasicAuth(basic("", "s3cret"), "s3cret", "production")).toEqual({ ok: true, user: "admin" });
  });

  it("rejects wrong or missing credentials", () => {
    expect(checkBasicAuth(basic("a", "nope"), "s3cret", "production")).toEqual({ ok: false, reason: "wrong" });
    expect(checkBasicAuth(null, "s3cret", "production")).toEqual({ ok: false, reason: "missing" });
    expect(checkBasicAuth("Bearer x", "s3cret", "production")).toEqual({ ok: false, reason: "missing" });
    expect(checkBasicAuth("Basic bm9jb2xvbg==", "s3cret", "production")).toEqual({ ok: false, reason: "wrong" });
  });

  it("is open in development without a password and closed in production", () => {
    expect(checkBasicAuth(null, undefined, "development").ok).toBe(true);
    expect(checkBasicAuth(null, "", "production")).toEqual({ ok: false, reason: "not_configured" });
  });

  it("lets anyone view a read-only demo", () => {
    expect(checkBasicAuth(null, "s3cret", "production", true)).toEqual({ ok: true, user: "demo-viewer" });
  });

  it("reads DEMO_READONLY", () => {
    expect(isDemoReadOnly({ DEMO_READONLY: "1" })).toBe(true);
    expect(isDemoReadOnly({ DEMO_READONLY: "true" })).toBe(true);
    expect(isDemoReadOnly({})).toBe(false);
  });
});

