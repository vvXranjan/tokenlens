import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "../../app/api/v1/chat/completions/route";

describe("POST /api/v1/chat/completions", () => {
  it("returns a structured 501 until the proxy is implemented", async () => {
    const request = new NextRequest(
      "http://localhost/api/v1/chat/completions",
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    );

    const response = await POST(request);
    const body = await response.json();

    expect(response.status).toBe(501);
    expect(body.error.code).toBe("proxy_not_implemented");
  });
});
