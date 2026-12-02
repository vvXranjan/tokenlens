import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { after, before, describe, it } from "node:test";
import { KEY, MODEL, PASSWORD, basic, chat, sleep, startApp, startDb, startProvider, waitFor } from "./harness.mjs";

let db, provider, app, demo;
const q = async (sql, params) => (await db.pg.query(sql, params)).rows;
const runId = (name) => `e2e-${name}-${Date.now()}`;
const userMsg = (content) => ({ model: MODEL, stream: true, messages: [{ role: "user", content }] });
const auth = { authorization: basic("e2e", PASSWORD) };

async function requestsFor(externalRunId, n = 1) {
  return waitFor(
    async () => {
      const rows = await q(
        `select r.* from requests r join runs ru on ru.id = r.run_id where ru.external_run_id = $1 order by r.created_at`,
        [externalRunId],
      );
      return rows.length >= n ? rows : null;
    },
    { label: `${n} request row(s) for ${externalRunId}` },
  );
}

before(async () => {
  db = await startDb(55432);
  provider = await startProvider(54010);
  app = await startApp(53999, {
    DATABASE_URL: db.url,
    OPENAI_BASE_URL: provider.url,
    DASHBOARD_PASSWORD: PASSWORD,
    SEMANTIC_CACHE_THRESHOLD: "0.98",
  });
});

after(async () => {
  app?.child.kill();
  demo?.child.kill();
  provider?.server.close();
  await db?.server.stop();
  await db?.pg.close();
});

describe("dashboard password", () => {
  it("rejects missing and wrong passwords, accepts the right one", async () => {
    assert.equal((await fetch(app.url)).status, 401);
    assert.equal((await fetch(app.url, { headers: { authorization: basic("x", "wrong") } })).status, 401);
    const ok = await fetch(app.url, { headers: auth });
    assert.equal(ok.status, 200);
    assert.match(await ok.text(), /Overview/);
  });

  it("keeps the About page public and free of private data", async () => {
    const r = await fetch(`${app.url}/about`);
    assert.equal(r.status, 200);
    const html = await r.text();
    assert.match(html, /agent cost and waste auditor/i);
    assert.match(html, /github\.com\/vvXranjan\/tokenlens/);
    assert.doesNotMatch(html, /e2e-agent|postgresql:\/\//);
    assert.equal((await fetch(`${app.url}/about/x`)).status, 401, "only /about itself is public");
  });
});

describe("proxy", () => {
  it("refuses calls without a provider key", async () => {
    const r = await fetch(`${app.url}/api/v1/chat/completions`, { method: "POST", body: "{}" });
    assert.equal(r.status, 401);
    assert.equal((await r.json()).error.code, "missing_api_key");
  });

  it("streams a completion through unchanged and records an accurate trace", async () => {
    const id = runId("stream");
    const before = provider.calls.length;
    const r = await chat(app.url, userMsg("Hello there, please answer briefly."), { "x-run-id": id, "x-agent-name": "e2e-agent" });
    assert.equal(r.status, 200);
    const text = await r.text();
    assert.ok(text.endsWith("data: [DONE]\n\n"));
    const streamed = text.split("\n").filter((l) => l.startsWith("data: {")).map((l) => JSON.parse(l.slice(6)).choices[0]?.delta?.content ?? "").join("");
    assert.equal(streamed, "Mock answer from the fake provider.");
    assert.doesNotMatch(text, /"choices":\[\]/, "usage-only chunk must be stripped when the client did not ask");
    const sent = provider.calls[before];
    assert.equal(sent.headers.authorization, `Bearer ${KEY}`);
    assert.equal(sent.headers["x-run-id"], undefined, "TokenLens headers must not leak to the provider");
    assert.deepEqual(sent.body.stream_options, { include_usage: true });

    const [row] = await requestsFor(id);
    assert.equal(row.status, "ok");
    assert.equal(row.agent_name, "e2e-agent");
    assert.ok(row.provider_input_tokens > 0);
    assert.equal(row.provider_output_tokens, 12);
    assert.equal(row.provider_reasoning_tokens, 5);
    assert.equal(row.priced, true);
    assert.ok(Number(row.cost_micro_usd) > 0);
    assert.equal(row.prompt_text, null, "prompt text is never stored by default");
    assert.ok(row.prompt_findings);
    const segs = await q(`select * from token_segments where request_id = $1`, [row.id]);
    assert.ok(segs.length >= 1);
  });

  it("passes non-streaming bodies through byte for byte", async () => {
    const r = await chat(app.url, { ...userMsg("non-stream please"), stream: false }, { "x-run-id": runId("json") });
    assert.equal(r.status, 200);
    const body = await r.json();
    assert.equal(body.choices[0].message.content, "Mock answer from the fake provider.");
  });

  it("passes provider errors through and records them as not billed", async () => {
    const id = runId("error");
    const r = await chat(app.url, { ...userMsg("x"), model: "mock-error" }, { "x-run-id": id });
    assert.equal(r.status, 500);
    assert.equal((await r.json()).error.message, "boom from provider");
    const [row] = await requestsFor(id);
    assert.equal(row.status, "error");
    assert.equal(row.http_status, 500);
    assert.equal(row.error_message, "boom from provider");
  });

  it("stores hostile run ids as plain data", async () => {
    const id = `x'); drop table runs; --${Date.now()}`;
    assert.equal((await chat(app.url, userMsg("hi"), { "x-run-id": id })).status, 200);
    await requestsFor(id);
    assert.ok((await q(`select count(*)::int n from runs`))[0].n > 0);
  });

  it("handles 25 concurrent streams without losing traces", async () => {
    const ids = Array.from({ length: 25 }, (_, i) => runId(`burst${i}`));
    const results = await Promise.all(ids.map(async (id) => {
      const r = await chat(app.url, userMsg(`burst ${id}`), { "x-run-id": id });
      return { status: r.status, text: await r.text() };
    }));
    assert.ok(results.every((x) => x.status === 200 && x.text.endsWith("data: [DONE]\n\n")));
    await waitFor(async () => {
      const [{ n }] = await q(`select count(*)::int n from runs where external_run_id like 'e2e-burst%'`);
      return n === 25;
    }, { label: "25 burst runs" });
  });
});

describe("loop guard", () => {
  it("stops a looping run before it reaches the provider", async () => {
    const id = runId("loop");
    const messages = [{ role: "user", content: "deploy it" }];
    for (let i = 0; i < 4; i++) {
      messages.push(
        { role: "assistant", content: null, tool_calls: [{ id: `c${i}`, type: "function", function: { name: "deploy", arguments: '{"env":"prod"}' } }] },
        { role: "tool", tool_call_id: `c${i}`, content: "Error: permission denied" },
      );
    }
    // Default is watch-only: the same loop goes through and is recorded.
    const watched = await chat(app.url, { model: MODEL, stream: true, messages }, { "x-run-id": `${id}-watch` });
    assert.equal(watched.status, 200);
    await watched.text();
    const before = provider.calls.length;
    const r = await chat(app.url, { model: MODEL, stream: true, messages }, { "x-run-id": id, "x-tokenlens-loop-guard": "enforce" });
    assert.equal(r.status, 422);
    assert.equal((await r.json()).error.code, "loop_detected");
    assert.equal(provider.calls.length, before, "provider must not be called");
    const [row] = await requestsFor(id);
    assert.equal(row.status, "blocked_loop");
    const [run] = await q(`select status from runs where external_run_id = $1`, [id]);
    assert.equal(run.status, "stopped_loop");
    const inc = await q(`select type from incidents i join runs r on r.id = i.run_id where r.external_run_id = $1`, [id]);
    assert.deepEqual(inc.map((x) => x.type), ["loop_detected"]);
  });
});

describe("guardrails", () => {
  it("enforces a per-run step limit using recorded steps", async () => {
    await q(`insert into guardrail_policies (agent_name, max_steps_per_run) values ('e2e-steps', 2)`);
    const id = runId("steps");
    const h = { "x-run-id": id, "x-agent-name": "e2e-steps" };
    for (let i = 1; i <= 2; i++) {
      const r = await chat(app.url, userMsg(`step ${i}`), h);
      assert.equal(r.status, 200);
      await r.text();
      await requestsFor(id, i);
    }
    const blocked = await chat(app.url, userMsg("step 3"), h);
    assert.equal(blocked.status, 403);
    assert.equal((await blocked.json()).error.code, "step_limit_exceeded");
  });

  it("refuses tools on the deny list", async () => {
    await q(`insert into guardrail_policies (agent_name, tool_denylist) values ('e2e-tools', '{shell}')`);
    const r = await chat(
      app.url,
      { ...userMsg("clean up"), tools: [{ type: "function", function: { name: "shell", parameters: { type: "object" } } }] },
      { "x-run-id": runId("tools"), "x-agent-name": "e2e-tools" },
    );
    const body = await r.json().catch(() => null);
    assert.equal(r.status, 403, JSON.stringify(body));
    assert.equal(body.error.code, "tool_denied");
    assert.deepEqual(body.error.guardrail.deniedTools, ["shell"]);
  });

  it("pauses a run above the approval threshold until a human approves", async () => {
    await q(`insert into guardrail_policies (agent_name, approval_threshold_micro_usd) values ('e2e-approve', 1)`);
    const id = runId("approve");
    const h = { "x-run-id": id, "x-agent-name": "e2e-approve" };
    const first = await chat(app.url, userMsg("first"), h);
    assert.equal(first.status, 200);
    await first.text();
    await requestsFor(id);
    const gated = await chat(app.url, userMsg("second"), h);
    assert.equal(gated.status, 403);
    assert.equal((await gated.json()).error.code, "approval_required");
    await waitFor(async () => (await q(`select a.status from approvals a join runs r on r.id = a.run_id where r.external_run_id = $1`, [id]))[0], { label: "pending approval" });
    await q(`update approvals set status = 'approved' where run_id = (select id from runs where external_run_id = $1)`, [id]);
    const third = await chat(app.url, userMsg("third"), h);
    assert.equal(third.status, 200);
    await third.text();
  });
});

describe("secret detector", () => {
  it("flags a pasted credential without storing it", async () => {
    const id = runId("secret");
    const r = await chat(app.url, userMsg("Why does postgresql://app:hunter2pass@db.example.com/prod fail?"), { "x-run-id": id });
    assert.equal(r.status, 200);
    await r.text();
    const [row] = await requestsFor(id);
    const inc = await waitFor(async () => (await q(`select * from incidents where run_id = $1 and type = 'secret_detected'`, [row.run_id]))[0], { label: "secret incident" });
    assert.equal(inc.detail.findings[0].kind, "db_url_with_password");
    const everything = JSON.stringify(await q(`select * from requests where id = $1`, [row.id])) + JSON.stringify(inc);
    assert.doesNotMatch(everything, /hunter2pass/);
  });
});

describe("RAG check", () => {
  it("records which retrieved chunks the answer used", async () => {
    const id = runId("rag");
    const r = await chat(
      app.url,
      {
        model: MODEL,
        stream: true,
        messages: [
          { role: "system", content: '<doc id="refunds">Refunds are issued to the original payment method within five business days.</doc><doc id="shipping">Standard shipping takes three to seven business days.</doc>' },
          { role: "user", content: "How long do refunds take?" },
        ],
      },
      { "x-run-id": id },
    );
    await r.text();
    const [row] = await requestsFor(id);
    const rag = await waitFor(async () => (await q(`select rag_findings from requests where id = $1`, [row.id]))[0].rag_findings, { label: "rag findings" });
    assert.deepEqual(rag.chunks.map((c) => [c.id, c.used]), [["refunds", true], ["shipping", false]]);
  });
});

describe("semantic cache (opt-in)", () => {
  it("misses, saves, then serves an identical question without calling the provider", async () => {
    const body = { ...userMsg("What is your refund policy for damaged items?"), stream: false };
    const h = { "x-tokenlens-semantic-cache": "on" };
    const miss = await chat(app.url, body, { ...h, "x-run-id": runId("cache1") });
    assert.equal(miss.headers.get("x-tokenlens-cache"), "miss");
    await miss.text();
    await waitFor(async () => (await q(`select count(*)::int n from semantic_cache_entries`))[0].n > 0, { label: "cache entry" });
    const chatCallsBefore = provider.calls.filter((c) => c.path === "/v1/chat/completions").length;
    const hit = await chat(app.url, body, { ...h, "x-run-id": runId("cache2") });
    assert.equal(hit.headers.get("x-tokenlens-cache"), "hit");
    assert.equal((await hit.json()).choices[0].message.content, "Mock answer from the fake provider.");
    assert.equal(provider.calls.filter((c) => c.path === "/v1/chat/completions").length, chatCallsBefore);
  });

  it("never caches requests that offer tools", async () => {
    const r = await chat(
      app.url,
      { ...userMsg("q"), stream: false, tools: [{ type: "function", function: { name: "search", parameters: { type: "object" } } }] },
      { "x-tokenlens-semantic-cache": "on" },
    );
    assert.equal(r.headers.get("x-tokenlens-cache"), "skipped");
    await r.text();
  });
});

describe("a real agent framework (smolagents)", () => {
  // CI installs smolagents; locally set BENCH_PYTHON to a Python that has it.
  const python = process.env.BENCH_PYTHON ?? "python3";
  const hasSmolagents = spawnSync(python, ["-c", "import smolagents"]).status === 0;

  it("runs through TokenLens: tool calls parsed, loop stopped in enforce mode", { skip: !hasSmolagents && "smolagents not installed" }, async () => {
    const tag = `e2e${Date.now()}`;
    const benchDir = new URL("../../../bench/agents/", import.meta.url);
    // Async spawn: the app runs in this process's event loop.
    const { spawn } = await import("node:child_process");
    const child = spawn(python, ["run_bench.py", "--base-url", `${app.url}/api/v1`, "--model", "mock-agent", "--tag", tag, "--repeats", "1", "--tasks", "order-total,invoice-total", "--max-steps", "6"], {
      cwd: benchDir, env: { ...process.env, GROQ_API_KEY: KEY }, stdio: ["ignore", "pipe", "pipe"],
    });
    let log = "";
    child.stdout.on("data", (d) => (log += d));
    child.stderr.on("data", (d) => (log += d));
    const code = await new Promise((r) => child.on("close", r));
    assert.equal(code, 0, log);
    const outFile = new URL(`out/${tag}.jsonl`, benchDir);
    const runs = Object.fromEntries(readFileSync(outFile, "utf8").trim().split("\n").map((l) => { const r = JSON.parse(l); return [`${r.task}/${r.mode}`, r]; }));
    rmSync(outFile);
    assert.equal(runs["order-total/monitor"].success, true);
    assert.equal(runs["order-total/enforce"].success, true, "the guard must not stop a healthy run");
    assert.equal(runs["invoice-total/monitor"].ended, "max_steps");
    assert.equal(runs["invoice-total/enforce"].ended, "stopped_by_tokenlens");

    const [inc] = await waitFor(async () => {
      const rows = await q(`select i.detail from incidents i join runs r on r.id = i.run_id where r.external_run_id = $1`, [`bench-${tag}-invoice-total-enforce-1`]);
      return rows.length ? rows : null;
    }, { label: "enforce loop incident" });
    assert.ok(inc.detail.signals.some((s) => s.type === "repeated_call"), "smolagents' text-encoded calls must be parsed");
    const segs = await q(
      `select distinct s.segment_type from token_segments s join requests r on r.id = s.request_id join runs ru on ru.id = r.run_id where ru.external_run_id = $1`,
      [`bench-${tag}-invoice-total-monitor-1`],
    );
    assert.ok(segs.some((s) => s.segment_type === "retry_error"), "tool errors count as retries");
  });
});

describe("pages render with real data", () => {
  it("serves every page", async () => {
    for (const [path, expect] of [
      ["/", /Secrets flagged[\s\S]*Cost by agent/],
      ["/incidents", /Incidents/],
      ["/approvals", /Approvals/],
      ["/guardrails", /e2e-steps/],
      ["/cache-lab", /Cache lab/],
      ["/rag", /RAG quality/],
      ["/inference-lab", /Inference lab/],
      ["/agent-bench", /Agent bench/],
    ]) {
      const r = await fetch(app.url + path, { headers: auth });
      assert.equal(r.status, 200, path);
      assert.match(await r.text(), expect, path);
    }
  });

  it("shows a run with its waste report, and not-found for bad run ids", async () => {
    const [{ id }] = await q(`select id from runs where external_run_id like 'e2e-stream-%' limit 1`);
    const r = await fetch(`${app.url}/runs/${id}`, { headers: auth });
    assert.equal(r.status, 200);
    const html = await r.text();
    assert.match(html, /Waste report/);
    assert.match(html, /Prompt cache/);
    // The root loading.tsx streams pages, so Next has already sent 200 when
    // notFound() runs; it then renders the not-found page with noindex.
    for (const bad of ["not-a-uuid", "00000000-0000-4000-8000-000000000000"]) {
      const res = await fetch(`${app.url}/runs/${bad}`, { headers: auth });
      const html = await res.text();
      assert.match(html, /could not be found/i, bad);
      assert.match(html, /noindex/, bad);
    }
  });
});

describe("read-only demo mode", () => {
  it("is public, labels itself, and refuses to proxy", async () => {
    demo = await startApp(53998, { DATABASE_URL: db.url, OPENAI_BASE_URL: provider.url, DEMO_READONLY: "1" });
    const page = await fetch(demo.url);
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /Read-only demo/);
    assert.match(html, /href="\/about"/);
    assert.equal((await fetch(`${demo.url}/about`)).status, 200);
    const r = await chat(demo.url, userMsg("hi"));
    assert.equal(r.status, 403);
    assert.equal((await r.json()).error.code, "demo_read_only");
  });
});
