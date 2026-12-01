// End-to-end harness: the real production build (`next start`) talking to a
// real Postgres wire protocol (pglite + pglite-socket, all real migrations,
// pgvector) and a fake OpenAI-compatible provider. Nothing in the app is
// mocked; only the outside world is.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

const webDir = fileURLToPath(new URL("..", import.meta.url));
export const PASSWORD = "e2e-dashboard-pass";
export const KEY = "gsk_e2e_fake_key_not_real";
export const MODEL = "openai/gpt-oss-20b"; // priced in pricing.ts

export const basic = (user, pass) => `Basic ${Buffer.from(`${user}:${pass}`).toString("base64")}`;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function waitFor(fn, { timeoutMs = 15000, everyMs = 150, label = "condition" } = {}) {
  const end = Date.now() + timeoutMs;
  let last;
  while (Date.now() < end) {
    last = await fn();
    if (last) return last;
    await sleep(everyMs);
  }
  throw new Error(`timed out waiting for ${label}`);
}

// ---------- database ----------
export async function startDb(port) {
  const pg = new PGlite({ extensions: { vector } });
  const dir = `${webDir}drizzle/`;
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    for (const stmt of readFileSync(dir + f, "utf8").split("--> statement-breakpoint")) {
      if (stmt.trim()) await pg.exec(stmt);
    }
  }
  const server = new PGLiteSocketServer({ db: pg, port, host: "127.0.0.1", maxConnections: 50 });
  await server.start();
  return { pg, server, url: `postgresql://postgres:postgres@127.0.0.1:${port}/postgres?sslmode=disable` };
}

// ---------- fake provider ----------
const sseLine = (o) => `data: ${JSON.stringify(o)}\n\n`;
function embed(text) {
  const h = createHash("sha256").update(text).digest();
  return Array.from({ length: 1536 }, (_, i) => (h[i % 32] - 128) / 128 + (i % 7) / 100);
}

export async function startProvider(port) {
  const calls = [];
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : {};
    calls.push({ path: req.url, headers: req.headers, body });
    if (req.headers.authorization !== `Bearer ${KEY}`) {
      res.writeHead(401, { "content-type": "application/json" });
      return res.end(JSON.stringify({ error: { message: "Invalid API Key", code: "invalid_api_key" } }));
    }
    if (req.url === "/v1/embeddings") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ data: [{ index: 0, embedding: embed(String(body.input)) }], usage: { prompt_tokens: 6 } }));
    }
    if (body.model === "mock-agent") return scriptedAgent(body, res);
    if (body.model === "mock-error") {
      res.writeHead(500, { "content-type": "application/json" });
      return res.end(JSON.stringify({ error: { message: "boom from provider" } }));
    }
    const text = JSON.stringify(body.messages ?? "");
    const doc = /<doc[^>]*>([^<]+)<\/doc>/.exec(text);
    const answer = doc ? doc[1].split(/(?<=\.)\s/)[0] : "Mock answer from the fake provider.";
    const usage = {
      prompt_tokens: Math.ceil(text.length / 4),
      completion_tokens: 12,
      total_tokens: Math.ceil(text.length / 4) + 12,
      prompt_tokens_details: { cached_tokens: 0 },
      completion_tokens_details: { reasoning_tokens: 5 },
    };
    if (!body.stream) {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(
        JSON.stringify({ id: "c1", object: "chat.completion", model: MODEL, choices: [{ index: 0, message: { role: "assistant", content: answer }, finish_reason: "stop" }], usage }),
      );
    }
    res.writeHead(200, { "content-type": "text/event-stream" });
    const base = { id: "c1", object: "chat.completion.chunk", model: MODEL };
    const chunks = [
      { ...base, choices: [{ index: 0, delta: { role: "assistant", content: "" } }] },
      ...answer.split(/(?<= )/).map((w) => ({ ...base, choices: [{ index: 0, delta: { content: w } }] })),
      { ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
    ];
    if (body.stream_options?.include_usage) chunks.push({ ...base, choices: [], usage });
    for (const c of chunks) {
      res.write(sseLine(c));
      await sleep(2);
    }
    res.end("data: [DONE]\n\n");
  });
  await new Promise((r) => server.listen(port, "127.0.0.1", r));
  return { server, calls, url: `http://127.0.0.1:${port}/v1` };
}

// A scripted model for real agent frameworks (smolagents): answers order
// questions in two steps, and keeps retrying the broken invoice tool the
// way a stuck model does. Tool calls use the API's native fields.
function scriptedAgent(body, res) {
  const task = JSON.stringify(body.messages.find((m) => m.role === "user")?.content ?? "");
  const seen = body.messages.filter((m) => /Observation:/.test(JSON.stringify(m.content ?? ""))).length;
  const call = /invoice/i.test(task)
    ? { name: "get_invoice", arguments: { order_id: "1042" } }
    : seen === 0
      ? { name: "get_order", arguments: { order_id: "1042" } }
      : { name: "final_answer", arguments: { answer: "The total of order 1042 is 224.00 USD." } };
  const prompt = Math.ceil(JSON.stringify(body.messages).length / 4);
  res.writeHead(200, { "content-type": "application/json" });
  res.end(
    JSON.stringify({
      id: "a1",
      object: "chat.completion",
      model: "mock-agent",
      choices: [{ index: 0, finish_reason: "tool_calls", message: { role: "assistant", content: null, tool_calls: [{ id: `c${seen}`, type: "function", function: { name: call.name, arguments: JSON.stringify(call.arguments) } }] } }],
      usage: { prompt_tokens: prompt, completion_tokens: 30, total_tokens: prompt + 30 },
    }),
  );
}

// ---------- app ----------
export async function startApp(port, env) {
  const child = spawn(process.execPath, [`${webDir}../../node_modules/next/dist/bin/next`, "start", "-p", String(port)], {
    cwd: webDir,
    // pglite-socket serves every connection from one Postgres session, so
    // parallel queries on separate connections can interleave. One app
    // connection keeps the database honest; real Postgres has no such limit.
    env: { ...process.env, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1", DATABASE_POOL_MAX: "1", ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  child.stdout.on("data", (d) => (log += d));
  child.stderr.on("data", (d) => (log += d));
  const url = `http://127.0.0.1:${port}`;
  await waitFor(
    async () => {
      try {
        const r = await fetch(`${url}/api/v1/chat/completions`, { method: "POST", body: "{}" });
        return r.status === 401 || r.status === 403;
      } catch {
        return false;
      }
    },
    { timeoutMs: 60000, label: `app on :${port}` },
  );
  return { child, url, log: () => log };
}

export function chat(url, body, headers = {}) {
  return fetch(`${url}/api/v1/chat/completions`, {
    method: "POST",
    headers: { authorization: `Bearer ${KEY}`, "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}
