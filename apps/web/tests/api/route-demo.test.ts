import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: (fn: () => unknown) => void fn() }));

describe("chat completions route in demo mode", () => {
  afterEach(() => {
    delete process.env.DEMO_READONLY;
  });

  it("refuses to proxy calls", async () => {
    process.env.DEMO_READONLY = "1";
    const { POST } = await import("../../app/api/v1/chat/completions/route");
    const res = await POST(new Request("http://x/api/v1/chat/completions", { method: "POST", body: "{}" }));
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe("demo_read_only");
  });
});
