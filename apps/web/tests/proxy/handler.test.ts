import { describe, expect, it, vi } from "vitest";
import { createChatCompletionsHandler, type ProxyDeps } from "../../src/proxy/handler";
import type { TraceRecord } from "../../src/proxy/trace";

const KEY = "sk-test-secret-key-123";
const PRICING = {
  "gpt-test": { inputUsdPerMTok: 1, cachedInputUsdPerMTok: 0.5, outputUsdPerMTok: 2, source: "https://example.test", checked: "2026-01-01" },
  "emb-test": { inputUsdPerMTok: 0.5, outputUsdPerMTok: 0, source: "https://example.test", checked: "2026-01-01" },
};

const sse = (obj: unknown) => `data: ${JSON.stringify(obj)}\n\n`;
const USAGE = {
  prompt_tokens: 100,
  completion_tokens: 20,
  total_tokens: 120,
  prompt_tokens_details: { cached_tokens: 40 },
  completion_tokens_details: { reasoning_tokens: 5 },
};
const CONTENT_EVENTS =
  sse({ model: "gpt-test-2025", choices: [{ index: 0, delta: { role: "assistant", content: "Hi" } }], usage: null }) +
  sse({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { name: "search", arguments: '{"b":2,' } }] } }], usage: null }) +
  sse({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '"a":1}' } }] } }], usage: null });
const USAGE_EVENT = sse({ model: "gpt-test-2025", choices: [], usage: USAGE });
const DONE = "data: [DONE]\n\n";

/** A Response whose body arrives in small pieces, to cross event boundaries. */
function streamingResponse(text: string, pieceSize = 7, status = 200): Response {
  const bytes = new TextEncoder().encode(text);
  let i = 0;
  return new Response(
    new ReadableStream<Uint8Array>({
      pull(controller) {
        if (i >= bytes.length) return controller.close();
        controller.enqueue(bytes.slice(i, i + pieceSize));
        i += pieceSize;
      },
    }),
    { status, headers: { "content-type": "text/event-stream" } },
  );
}

function setup(overrides: Partial<ProxyDeps> = {}) {
  const tasks: (() => Promise<void>)[] = [];
  const traces: TraceRecord[] = [];
  const errors: string[] = [];
  let clock = 1000;
  const deps: ProxyDeps = {
    fetch: vi.fn(async () => streamingResponse(CONTENT_EVENTS + USAGE_EVENT + DONE)),
    upstreamBaseUrl: "https://provider.test/v1/",
    writeTrace: vi.fn(async (r: TraceRecord) => {
      traces.push(r);
    }),
    schedule: (task) => {
      tasks.push(task);
    },
    now: () => (clock += 10),
    logError: (message) => errors.push(message),
    pricing: PRICING,
    ...overrides,
  };
  const POST = createChatCompletionsHandler(deps);
  const runScheduled = () => Promise.all(tasks.map((t) => t()));
  return { deps, POST, traces, errors, runScheduled };
}

function req(body: unknown, headers: Record<string, string> = {}) {
  return new Request("http://localhost/api/v1/chat/completions", {
    method: "POST",
    headers: { authorization: `Bearer ${KEY}`, "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const streamBody = { model: "gpt-test", stream: true, messages: [{ role: "user", content: "hi" }] };

describe("chat completions proxy", () => {
  it("streams events through unchanged when the client asked for usage", async () => {
    const { POST } = setup();
    const res = await POST(req({ ...streamBody, stream_options: { include_usage: true } }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/event-stream");
    expect(await res.text()).toBe(CONTENT_EVENTS + USAGE_EVENT + DONE);
  });

  it("strips the injected usage chunk when the client did not ask for it", async () => {
    const { POST } = setup();
    const res = await POST(req(streamBody));
    expect(await res.text()).toBe(CONTENT_EVENTS + DONE);
  });

  it("asks the provider for usage and forwards the key and org headers only", async () => {
    const { POST, deps } = setup();
    await (await POST(req(streamBody, { "x-run-id": "r1", "openai-project": "p1", cookie: "c=1" }))).text();
    const [url, init] = vi.mocked(deps.fetch).mock.calls[0]!;
    expect(url).toBe("https://provider.test/v1/chat/completions");
    expect(JSON.parse(init!.body as string).stream_options).toEqual({ include_usage: true });
    const headers = init!.headers as Headers;
    expect(headers.get("authorization")).toBe(`Bearer ${KEY}`);
    expect(headers.get("openai-project")).toBe("p1");
    expect(headers.get("cookie")).toBeNull();
    expect(headers.get("x-run-id")).toBeNull();
  });

  it("records provider usage, cost, tool calls and run headers after the stream ends", async () => {
    const { POST, traces, runScheduled } = setup();
    const res = await POST(
      req(streamBody, { "x-run-id": "run-42", "x-agent-name": "orchestrator", "x-step-id": "3" }),
    );
    await res.text();
    await runScheduled();
    expect(traces).toHaveLength(1);
    const t = traces[0]!;
    expect(t).toMatchObject({
      externalRunId: "run-42",
      agentName: "orchestrator",
      stepId: "3",
      provider: "openai",
      model: "gpt-test-2025",
      status: "ok",
      httpStatus: 200,
      errorMessage: null,
      usage: USAGE,
      costMicroUsd: 120,
      priced: true,
    });
    expect(t.toolCalls).toHaveLength(1);
    expect(t.toolCalls[0]!.toolName).toBe("search");
    expect(t.promptHash).toMatch(/^[0-9a-f]{64}$/);
    expect(t.timeToFirstTokenMs).toBeGreaterThan(0);
    expect(JSON.stringify(t)).not.toContain(KEY);
  });

  it("waits for the stream to finish before writing the trace", async () => {
    const { POST, traces, runScheduled } = setup();
    const res = await POST(req(streamBody));
    const pending = runScheduled();
    await new Promise((r) => setTimeout(r, 5));
    expect(traces).toHaveLength(0);
    await res.text();
    await pending;
    expect(traces).toHaveLength(1);
  });

  it("rejects a missing key without calling the provider", async () => {
    const { POST, deps, runScheduled, traces } = setup();
    const res = await POST(
      new Request("http://localhost/x", { method: "POST", body: JSON.stringify(streamBody) }),
    );
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe("missing_api_key");
    expect(deps.fetch).not.toHaveBeenCalled();
    await runScheduled();
    expect(traces).toHaveLength(0);
  });

  it("rejects invalid JSON", async () => {
    const { POST } = setup();
    const res = await POST(req("{not json"));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("invalid_json");
  });

  it("passes provider errors through and records them", async () => {
    const errorBody = JSON.stringify({ error: { message: "Rate limit reached", type: "rate_limit" } });
    const { POST, traces, runScheduled } = setup({
      fetch: vi.fn(async () => new Response(errorBody, { status: 429, headers: { "content-type": "application/json" } })),
    });
    const res = await POST(req(streamBody));
    expect(res.status).toBe(429);
    expect(await res.text()).toBe(errorBody);
    await runScheduled();
    expect(traces[0]).toMatchObject({ status: "error", httpStatus: 429, errorMessage: "Rate limit reached", priced: false });
  });

  it("returns 502 when the provider is unreachable", async () => {
    const { POST, traces, runScheduled } = setup({
      fetch: vi.fn(async () => {
        throw new TypeError("fetch failed");
      }),
    });
    const res = await POST(req(streamBody));
    expect(res.status).toBe(502);
    expect((await res.json()).error.code).toBe("upstream_unreachable");
    await runScheduled();
    expect(traces[0]).toMatchObject({ status: "error", httpStatus: null });
  });

  it("does not break the response when the trace write fails", async () => {
    const { POST, errors, runScheduled } = setup({
      writeTrace: vi.fn(async () => {
        throw new Error("connection refused");
      }),
    });
    const res = await POST(req(streamBody));
    expect(await res.text()).toBe(CONTENT_EVENTS + DONE);
    await expect(runScheduled()).resolves.toBeDefined();
    expect(errors).toEqual(["trace write failed"]);
  });

  it("handles non-streaming responses and returns the body unchanged", async () => {
    const body = JSON.stringify({
      model: "gpt-test",
      choices: [{ message: { role: "assistant", content: "ok" } }],
      usage: { prompt_tokens: 10, completion_tokens: 5 },
    });
    const { POST, deps, traces, runScheduled } = setup({
      fetch: vi.fn(async () => new Response(body, { status: 200, headers: { "content-type": "application/json" } })),
    });
    const res = await POST(req({ model: "gpt-test", messages: [] }));
    expect(await res.text()).toBe(body);
    const sent = JSON.parse(vi.mocked(deps.fetch).mock.calls[0]![1]!.body as string);
    expect(sent.stream_options).toBeUndefined();
    await runScheduled();
    // 10*1 + 5*2
    expect(traces[0]).toMatchObject({ status: "ok", costMicroUsd: 20, priced: true, timeToFirstTokenMs: null });
  });

  it("marks cost unknown when the stream carries no usage", async () => {
    const { POST, traces, runScheduled } = setup({
      fetch: vi.fn(async () => streamingResponse(CONTENT_EVENTS + DONE)),
    });
    await (await POST(req(streamBody))).text();
    await runScheduled();
    expect(traces[0]).toMatchObject({ status: "ok", priced: false, costMicroUsd: 0, errorMessage: "provider sent no usage; cost unknown" });
  });

  it("records a client disconnect", async () => {
    const { POST, traces, runScheduled } = setup();
    const res = await POST(req(streamBody));
    await res.body!.cancel();
    await runScheduled();
    expect(traces[0]).toMatchObject({ status: "error", errorMessage: "client disconnected" });
  });

  describe("loop guard", () => {
    const stuck = (): unknown[] => {
      const messages: unknown[] = [{ role: "user", content: "deploy it" }];
      for (let i = 0; i < 4; i++) {
        messages.push(
          { role: "assistant", content: null, tool_calls: [{ id: `c${i}`, type: "function", function: { name: "deploy", arguments: '{"env":"prod"}' } }] },
          { role: "tool", tool_call_id: `c${i}`, content: "Error: permission denied" },
        );
      }
      return messages;
    };
    const looping = { model: "gpt-test", stream: true, messages: stuck() };

    it("records but does not block by default (watch-only)", async () => {
      const { POST, deps, traces, runScheduled } = setup();
      const res = await POST(req(looping));
      expect(res.status).toBe(200);
      await res.text();
      expect(deps.fetch).toHaveBeenCalledOnce();
      await runScheduled();
      expect(traces[0]).toMatchObject({ status: "ok", incident: { type: "loop_detected", detail: { mode: "monitor" } } });
    });

    it("blocks a looping run in enforce mode before calling the provider and records why", async () => {
      const { POST, deps, traces, runScheduled } = setup({ loopGuard: "enforce" });
      const res = await POST(req(looping, { "x-run-id": "r9" }));
      expect(res.status).toBe(422);
      const body = await res.json();
      expect(body.error.code).toBe("loop_detected");
      // One tool repeated is a retry streak (repeated_call), not a cycle.
      expect(body.error.loop.signals.map((s: { type: string }) => s.type)).toContain("repeated_call");
      expect(deps.fetch).not.toHaveBeenCalled();
      await runScheduled();
      expect(traces[0]).toMatchObject({
        externalRunId: "r9",
        status: "blocked_loop",
        httpStatus: 422,
        stopRun: "stopped_loop",
        incident: { type: "loop_detected", detail: { mode: "enforce" } },
      });
    });

    it("lets the call through in monitor mode but still records the incident", async () => {
      const { POST, deps, traces, runScheduled } = setup({ loopGuard: "monitor" });
      const res = await POST(req(looping));
      expect(res.status).toBe(200);
      await res.text();
      expect(deps.fetch).toHaveBeenCalledOnce();
      await runScheduled();
      expect(traces[0]).toMatchObject({ status: "ok", incident: { detail: { mode: "monitor" } } });
      expect(traces[0]!.stopRun).toBeUndefined();
    });

    it("lets a caller choose enforce or monitor for its own calls, but never override the operator's off", async () => {
      const lowered = setup({ loopGuard: "enforce" });
      const res = await lowered.POST(req(looping, { "x-tokenlens-loop-guard": "monitor" }));
      expect(res.status).toBe(200);
      await res.text();

      const opted = setup();
      const res1 = await opted.POST(req(looping, { "x-tokenlens-loop-guard": "enforce" }));
      expect(res1.status).toBe(422);

      const raised = setup({ loopGuard: "off" });
      const res2 = await raised.POST(req(looping, { "x-tokenlens-loop-guard": "enforce" }));
      expect(res2.status).toBe(200);
      await res2.text();
      await raised.runScheduled();
      expect(raised.traces[0]!.incident).toBeUndefined();
    });

    it("does not trip on a healthy conversation", async () => {
      const { POST, traces, runScheduled } = setup();
      await (await POST(req(streamBody))).text();
      await runScheduled();
      expect(traces[0]!.incident).toBeUndefined();
    });
  });

  it("stores the prompt split as hashed segments, never the text", async () => {
    const { POST, traces, runScheduled } = setup();
    const body = {
      model: "gpt-test",
      stream: true,
      tools: [{ type: "function", function: { name: "search" } }],
      messages: [
        { role: "system", content: "You are a careful agent." },
        { role: "user", content: "secret project details" },
      ],
    };
    await (await POST(req(body))).text();
    await runScheduled();
    const segs = traces[0]!.segments;
    expect(segs.map((s) => s.type)).toEqual(["tool_schema", "system", "history"]);
    expect(segs.every((s) => /^[0-9a-f]{64}$/.test(s.contentHash))).toBe(true);
    expect(JSON.stringify(traces[0])).not.toContain("secret project details");
    expect(traces[0]!.promptFindings).toMatchObject({ version: 1, volatile: [], systemNotFirst: false });
  });

  describe("guardrails", () => {
    const allow = async () => ({ allow: true as const, approvalState: "none" as const });

    it("does not call the provider when a guardrail blocks, and returns a clear error", async () => {
      const { POST, deps, traces, runScheduled } = setup({
        guardrails: async () => ({
          allow: false,
          code: "budget_exceeded",
          message: "This run has spent $1.0000 of its $1.0000 budget.",
          detail: { scope: "run", spentMicroUsd: 1_000_000, limitMicroUsd: 1_000_000 },
          approvalState: "none",
        }),
      });
      const res = await POST(req(streamBody, { "x-run-id": "r1" }));
      expect(res.status).toBe(402);
      const body = await res.json();
      expect(body.error).toMatchObject({ code: "budget_exceeded", guardrail: { scope: "run" } });
      expect(deps.fetch).not.toHaveBeenCalled();
      await runScheduled();
      expect(traces[0]).toMatchObject({
        status: "blocked_budget",
        httpStatus: 402,
        stopRun: "stopped_budget",
        incident: { type: "budget_exceeded" },
      });
    });

    it("passes the agent, run and offered tools to the check", async () => {
      const guardrails = vi.fn(allow);
      const { POST } = setup({ guardrails });
      const body = { ...streamBody, tools: [{ type: "function", function: { name: "shell" } }] };
      await (await POST(req(body, { "x-run-id": "r2", "x-agent-name": "ops" }))).text();
      expect(guardrails).toHaveBeenCalledWith({ agentName: "ops", externalRunId: "r2", offeredTools: ["shell"] });
    });

    it("opens an approval and records one incident the first time only", async () => {
      const blocked = (approvalState: "none" | "pending") => async () => ({
        allow: false as const,
        code: "approval_required" as const,
        message: "approve",
        detail: { spentMicroUsd: 600, thresholdMicroUsd: 500 },
        approvalState,
      });
      const first = setup({ guardrails: blocked("none") });
      expect((await first.POST(req(streamBody, { "x-run-id": "r3" }))).status).toBe(403);
      await first.runScheduled();
      expect(first.traces[0]).toMatchObject({
        status: "blocked_approval",
        incident: { type: "approval_required" },
        requestApproval: { spentMicroUsd: 600, thresholdMicroUsd: 500 },
      });

      const retry = setup({ guardrails: blocked("pending") });
      await retry.POST(req(streamBody, { "x-run-id": "r3" }));
      await retry.runScheduled();
      expect(retry.traces[0]!.incident).toBeUndefined();
    });

    it("fails open by default when the check errors, and closed when configured", async () => {
      const broken = async () => {
        throw new Error("db down");
      };
      const open = setup({ guardrails: broken });
      const res = await open.POST(req(streamBody));
      expect(res.status).toBe(200);
      await res.text();
      expect(open.errors).toContain("guardrail check failed");

      const closed = setup({ guardrails: broken, guardrailsFailMode: "closed" });
      const res2 = await closed.POST(req(streamBody));
      expect(res2.status).toBe(503);
      expect(closed.deps.fetch).not.toHaveBeenCalled();
    });

    it("runs the loop guard before guardrails", async () => {
      const guardrails = vi.fn(allow);
      const { POST } = setup({ guardrails, loopGuard: "enforce" });
      const messages: unknown[] = [{ role: "user", content: "go" }];
      for (let i = 0; i < 4; i++) {
        messages.push(
          { role: "assistant", content: null, tool_calls: [{ id: `c${i}`, function: { name: "deploy", arguments: "{}" } }] },
          { role: "tool", tool_call_id: `c${i}`, content: "Error: denied" },
        );
      }
      expect((await POST(req({ ...streamBody, messages }))).status).toBe(422);
      expect(guardrails).not.toHaveBeenCalled();
    });
  });

  describe("semantic cache", () => {
    const entry = { model: "gpt-test", content: "Refunds take 5 business days.", finishReason: "stop" };
    const question = { model: "gpt-test", stream: false, messages: [{ role: "user", content: "How long do refunds take?" }] };
    const answer = JSON.stringify({
      model: "gpt-test",
      choices: [{ index: 0, message: { role: "assistant", content: "About 5 days." }, finish_reason: "stop" }],
      usage: { prompt_tokens: 10, completion_tokens: 5 },
    });
    const cacheDeps = (similarity: number | null) => ({
      threshold: 0.95,
      embed: vi.fn(async () => ({ embedding: [0.1, 0.2], model: "emb-test", tokens: 8 })),
      lookup: vi.fn(async () => (similarity === null ? null : { id: "e1", similarity, entry })),
      recordHit: vi.fn(async () => {}),
      save: vi.fn(async () => {}),
    });
    const jsonFetch = () => vi.fn(async () => new Response(answer, { status: 200, headers: { "content-type": "application/json" } }));
    const on = { "x-tokenlens-semantic-cache": "on" };

    it("serves a hit without calling the provider and records it", async () => {
      const semanticCache = cacheDeps(0.97);
      const { POST, deps, traces, runScheduled } = setup({ semanticCache, fetch: jsonFetch() });
      const res = await POST(req(question, on));
      expect(res.headers.get("x-tokenlens-cache")).toBe("hit");
      const body = await res.json();
      expect(body.choices[0].message.content).toBe(entry.content);
      expect(body.usage.total_tokens).toBe(0);
      expect(deps.fetch).not.toHaveBeenCalled();
      expect(semanticCache.embed).toHaveBeenCalledWith("How long do refunds take?", `Bearer ${KEY}`);
      await runScheduled();
      // Embedding: 8 tokens at $0.5 per 1M = 4 micro-USD; no chat call.
      expect(traces[0]).toMatchObject({ status: "ok", costMicroUsd: 4, priced: true, semanticCache: { status: "hit", entryId: "e1", embeddingTokens: 8 } });
      expect(semanticCache.recordHit).toHaveBeenCalledWith("e1");
    });

    it("streams a hit as valid SSE", async () => {
      const { POST } = setup({ semanticCache: cacheDeps(0.99) });
      const res = await POST(req({ ...question, stream: true }, on));
      const text = await res.text();
      expect(res.headers.get("content-type")).toBe("text/event-stream");
      expect(text).toContain(entry.content);
      expect(text.endsWith("data: [DONE]\n\n")).toBe(true);
    });

    it("treats a match below the threshold as a miss and saves the new answer", async () => {
      const semanticCache = cacheDeps(0.9);
      const { POST, deps, traces, runScheduled } = setup({ semanticCache, fetch: jsonFetch() });
      const res = await POST(req(question, on));
      expect(res.headers.get("x-tokenlens-cache")).toBe("miss");
      expect(await res.text()).toBe(answer);
      expect(deps.fetch).toHaveBeenCalledOnce();
      await runScheduled();
      // Chat 10*1 + 5*2 = 20, plus embedding 8*0.5 = 4.
      expect(traces[0]).toMatchObject({ semanticCache: { status: "miss", similarity: 0.9 }, costMicroUsd: 24, priced: true });
      expect(semanticCache.save).toHaveBeenCalledWith(expect.any(String), [0.1, 0.2], {
        model: "gpt-test",
        content: "About 5 days.",
        finishReason: "stop",
      });
    });

    it("saves streamed answers too, assembled from the chunks", async () => {
      const semanticCache = cacheDeps(null);
      const events =
        sse({ model: "gpt-test", choices: [{ index: 0, delta: { content: "About " } }] }) +
        sse({ choices: [{ index: 0, delta: { content: "5 days." }, finish_reason: "stop" }] }) +
        USAGE_EVENT +
        DONE;
      const { POST, runScheduled } = setup({ semanticCache, fetch: vi.fn(async () => streamingResponse(events)) });
      await (await POST(req({ ...question, stream: true }, on))).text();
      await runScheduled();
      expect(semanticCache.save).toHaveBeenCalledWith(expect.any(String), [0.1, 0.2], expect.objectContaining({ content: "About 5 days." }));
    });

    it("does nothing unless the request opts in", async () => {
      const semanticCache = cacheDeps(0.99);
      const { POST } = setup({ semanticCache, fetch: jsonFetch() });
      const res = await POST(req(question));
      expect(res.headers.get("x-tokenlens-cache")).toBeNull();
      expect(semanticCache.embed).not.toHaveBeenCalled();
    });

    it("skips ineligible requests (tools) and says why", async () => {
      const semanticCache = cacheDeps(0.99);
      const { POST, traces, runScheduled } = setup({ semanticCache, fetch: jsonFetch() });
      const res = await POST(req({ ...question, tools: [{ type: "function", function: { name: "x" } }] }, on));
      expect(res.headers.get("x-tokenlens-cache")).toBe("skipped");
      await res.text();
      await runScheduled();
      expect(traces[0]!.semanticCache).toEqual({ status: "skipped", reason: "tools offered" });
      expect(semanticCache.embed).not.toHaveBeenCalled();
    });

    it("falls back to the provider if the cache fails", async () => {
      const semanticCache = { ...cacheDeps(0.99), embed: vi.fn(async () => { throw new Error("timeout"); }) };
      const { POST, deps, errors } = setup({ semanticCache, fetch: jsonFetch() });
      const res = await POST(req(question, on));
      expect(res.status).toBe(200);
      expect(await res.text()).toBe(answer);
      expect(deps.fetch).toHaveBeenCalledOnce();
      expect(errors).toContain("semantic cache lookup failed");
    });

    it("does not save errors or truncated answers", async () => {
      const semanticCache = cacheDeps(null);
      const truncated = JSON.stringify({ model: "gpt-test", choices: [{ message: { content: "Abo" }, finish_reason: "length" }] });
      const { POST, runScheduled } = setup({
        semanticCache,
        fetch: vi.fn(async () => new Response(truncated, { status: 200, headers: { "content-type": "application/json" } })),
      });
      await (await POST(req(question, on))).text();
      await runScheduled();
      expect(semanticCache.save).not.toHaveBeenCalled();
    });
  });

  describe("secret guard", () => {
    const leaky = {
      ...streamBody,
      messages: [{ role: "user", content: "Why does this fail? postgresql://app:hunter22pass@db.example.com/prod" }],
    };

    it("flags by default: forwards the call and records kinds only", async () => {
      const { POST, deps, traces, runScheduled } = setup();
      const res = await POST(req(leaky));
      expect(res.status).toBe(200);
      await res.text();
      expect(deps.fetch).toHaveBeenCalledOnce();
      await runScheduled();
      expect(traces[0]!.extraIncidents).toEqual([
        { type: "secret_detected", detail: { mode: "flag", findings: [{ kind: "db_url_with_password", where: "user", count: 1 }] } },
      ]);
      expect(JSON.stringify(traces[0])).not.toContain("hunter22pass");
    });

    it("blocks when configured, without calling the provider", async () => {
      const { POST, deps, traces, runScheduled } = setup({ secretGuard: "block" });
      const res = await POST(req(leaky));
      expect(res.status).toBe(422);
      const body = await res.json();
      expect(body.error).toMatchObject({ code: "secret_detected", secrets: [{ kind: "db_url_with_password", where: "user" }] });
      expect(JSON.stringify(body)).not.toContain("hunter22pass");
      expect(deps.fetch).not.toHaveBeenCalled();
      await runScheduled();
      expect(traces[0]).toMatchObject({ status: "blocked_secret", incident: { type: "secret_detected" } });
    });

    it("lets a request lower the guard but not raise it", async () => {
      const lowered = setup({ secretGuard: "block" });
      expect((await lowered.POST(req(leaky, { "x-tokenlens-secret-guard": "flag" }))).status).toBe(200);
      const off = setup({ secretGuard: "off" });
      const res = await off.POST(req(leaky, { "x-tokenlens-secret-guard": "block" }));
      expect(res.status).toBe(200);
      await res.text();
      await off.runScheduled();
      expect(off.traces[0]!.extraIncidents).toBeUndefined();
    });
  });

  describe("RAG check", () => {
    const doc = (id: string, text: string) => `<doc id="${id}">${text}</doc>`;
    const ragBody = {
      model: "gpt-test",
      stream: true,
      messages: [
        {
          role: "system",
          content:
            "Answer from the documents.\n" +
            doc("refunds", "Refunds are issued to the original payment method within 5 business days after the return is received.") +
            doc("shipping", "Standard shipping takes 3 to 7 business days. Express shipping arrives in 1 to 2 days."),
        },
        { role: "user", content: "How long do refunds take?" },
      ],
    };
    const answerEvents =
      sse({ model: "gpt-test", choices: [{ index: 0, delta: { content: "Refunds go to the original payment method within 5 business days after the return is received." } }] }) +
      sse({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] }) +
      USAGE_EVENT +
      DONE;

    it("records which retrieved chunks the answer used, with no text", async () => {
      const { POST, traces, runScheduled } = setup({ fetch: vi.fn(async () => streamingResponse(answerEvents)) });
      await (await POST(req(ragBody))).text();
      await runScheduled();
      const rag = traces[0]!.ragFindings as { chunks: { id: string; used: boolean; estimatedTokens: number; contentHash: string }[]; passSentences: number };
      expect(rag.chunks.map((c) => [c.id, c.used])).toEqual([
        ["refunds", true],
        ["shipping", false],
      ]);
      expect(rag.chunks[1]!.estimatedTokens).toBeGreaterThan(0);
      expect(rag.passSentences).toBe(1);
      expect(JSON.stringify(rag)).not.toContain("Express shipping");
      expect(traces[0]!.segments.map((s) => s.type)).toContain("rag_chunk");
    });

    it("skips the check when nothing is marked as retrieval", async () => {
      const { POST, traces, runScheduled } = setup();
      await (await POST(req(streamBody))).text();
      await runScheduled();
      expect(traces[0]!.ragFindings).toBeUndefined();
    });
  });
});

