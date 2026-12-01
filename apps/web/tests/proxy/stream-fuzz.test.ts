// Stress tests for the streaming path: the same provider bytes, cut into
// thousands of random chunkings, must always reach the client unchanged
// (minus the usage chunk TokenLens itself asked for) and always produce the
// same trace. Seeded, so any failure reproduces.
import { describe, expect, it, vi } from "vitest";
import { createChatCompletionsHandler, type ProxyDeps } from "../../src/proxy/handler";
import type { TraceRecord } from "../../src/proxy/trace";

const KEY = "sk-fuzz-key";
const PRICING = { "gpt-test": { inputUsdPerMTok: 1, outputUsdPerMTok: 2, source: "https://example.test", checked: "2026-01-01" } };
const USAGE = { prompt_tokens: 50, completion_tokens: 9, total_tokens: 59, completion_tokens_details: { reasoning_tokens: 3 } };

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Provider output: multi-byte text, a split tool call, comments, usage. */
function providerStream(nl: "\n" | "\r\n", { trailingBlank = true } = {}) {
  const ev = (o: unknown) => `data: ${JSON.stringify(o)}${nl}${nl}`;
  const content = ev({ model: "gpt-test", choices: [{ index: 0, delta: { role: "assistant", content: "नमस्ते 👋🏽 — " } }] }) +
    `: keep-alive${nl}${nl}` +
    ev({ choices: [{ index: 0, delta: { content: "naïve café ✓ 中文" } }] }) +
    ev({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: "t1", function: { name: "lookup", arguments: '{"q":' } }] } }] }) +
    ev({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '"ü"}' } }] } }] }) +
    ev({ choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] });
  const usage = ev({ model: "gpt-test", choices: [], usage: USAGE });
  const done = trailingBlank ? `data: [DONE]${nl}${nl}` : "data: [DONE]";
  return { content, usage, done, full: content + usage + done };
}

function chunked(bytes: Uint8Array, random: () => number, failAfter?: number): Response {
  const pieces: Uint8Array[] = [];
  for (let i = 0; i < bytes.length; ) {
    const n = 1 + Math.floor(random() ** 2 * 48);
    pieces.push(bytes.slice(i, i + n));
    i += n;
  }
  let k = 0;
  return new Response(
    new ReadableStream<Uint8Array>({
      pull(c) {
        if (failAfter !== undefined && k === failAfter) return c.error(new Error("socket hang up"));
        if (k >= pieces.length) return c.close();
        c.enqueue(pieces[k++]!);
      },
    }),
    { status: 200, headers: { "content-type": "text/event-stream" } },
  );
}

function run(upstream: Response, clientBody: Record<string, unknown> = {}) {
  const tasks: (() => Promise<void>)[] = [];
  const traces: TraceRecord[] = [];
  let clock = 0;
  const deps: ProxyDeps = {
    fetch: vi.fn(async () => upstream),
    upstreamBaseUrl: "https://provider.test/v1/",
    writeTrace: async (r) => void traces.push(r),
    schedule: (t) => void tasks.push(t),
    now: () => (clock += 1),
    logError: () => {},
    pricing: PRICING,
    loopGuard: "off",
  };
  const POST = createChatCompletionsHandler(deps);
  const request = new Request("http://localhost/api/v1/chat/completions", {
    method: "POST",
    headers: { authorization: `Bearer ${KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ model: "gpt-test", stream: true, messages: [{ role: "user", content: "hi" }], ...clientBody }),
  });
  return { response: POST(request), traces, settle: () => Promise.all(tasks.map((t) => t())) };
}

const encode = (s: string) => new TextEncoder().encode(s);

describe("streaming under random chunk boundaries", () => {
  for (const nl of ["\n", "\r\n"] as const) {
    it(`passes ${nl === "\n" ? "LF" : "CRLF"} streams through byte-exact across 400 random chunkings`, async () => {
      const s = providerStream(nl);
      const random = rng(nl.length * 7919);
      for (let i = 0; i < 400; i++) {
        const wantsUsage = i % 2 === 0;
        const { response, traces, settle } = run(chunked(encode(s.full), random), wantsUsage ? { stream_options: { include_usage: true } } : {});
        const text = await (await response).text();
        await settle();
        expect(text, `iteration ${i}`).toBe(wantsUsage ? s.full : s.content + s.done);
        const t = traces[0]!;
        expect(t.status).toBe("ok");
        expect(t.errorMessage).toBeNull();
        expect(t.usage).toEqual(USAGE);
        expect(t.toolCalls.map((c) => [c.toolName, c.normalizedArgsHash.length])).toEqual([["lookup", 64]]);
      }
    });
  }

  it("delivers a final event that has no trailing blank line", async () => {
    const s = providerStream("\n", { trailingBlank: false });
    const random = rng(42);
    for (let i = 0; i < 100; i++) {
      const { response } = run(chunked(encode(s.full), random));
      expect(await (await response).text()).toBe(s.content + s.done);
    }
  });

  it("records an error trace when the provider connection drops mid-stream", async () => {
    const s = providerStream("\n");
    const { response, traces, settle } = run(chunked(encode(s.full), rng(7), 3));
    await expect((await response).text()).rejects.toThrow();
    await settle();
    expect(traces[0]).toMatchObject({ status: "error", errorMessage: "upstream stream failed" });
  });

  it("records the call when the client disconnects mid-stream", async () => {
    const s = providerStream("\n");
    const { response, traces, settle } = run(chunked(encode(s.full), rng(9)));
    const reader = (await response).body!.getReader();
    await reader.read();
    await reader.cancel("user closed tab");
    await settle();
    expect(traces[0]).toMatchObject({ status: "error", errorMessage: "client disconnected" });
  });

  it("keeps the stream moving through long runs of comment-only chunks", async () => {
    const s = providerStream("\n");
    const noisy = ": ping\n\n".repeat(500) + s.full;
    const { response } = run(chunked(encode(noisy), rng(3)));
    expect(await (await response).text()).toBe(": ping\n\n".repeat(500) + s.content + s.done);
  });
});
