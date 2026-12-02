/**
 * Writes three synthetic agent runs into the database through the real
 * proxy handler, so the dashboard has something to show. No provider is
 * called and no API key is needed.
 *
 * Everything this writes is DEMO data: agents are named "demo-*", usage
 * numbers come from a ~4 chars/token estimate of the prompt, prompt caching
 * is simulated (prefix reuse within a run), and costs are unpriced. It also
 * creates one guardrail policy for the agent "demo-guarded". Never quote
 * these numbers as benchmarks.
 *
 *   npm run demo:seed            (from apps/web, reads .env.local)
 */
import { estimateTokens } from "@tokenlens/core";
import { closeDb, getDb } from "../src/db/client";
import { guardrailPolicies } from "../src/db/schema";
import { checkGuardrails, clearGuardrailCache } from "../src/guardrails/load";
import { createChatCompletionsHandler } from "../src/proxy/handler";
import { writeTrace } from "../src/proxy/trace";

try {
  process.loadEnvFile(".env.local");
} catch {
  // Fine if DATABASE_URL is already in the environment.
}

type Msg = Record<string, unknown>;
const runTag = Date.now().toString(36);
const pending: Promise<void>[] = [];
let failedWrites = 0;

// Simulated prompt cache: a call reuses the previous call's prompt as a
// prefix if its tools and first message (system prompt) are unchanged.
const lastPromptByPrefix = new Map<string, number>();
function simulatedCachedTokens(body: Msg, promptTokens: number): number {
  const first = Array.isArray(body.messages) ? JSON.stringify(body.messages[0]) : "";
  const key = JSON.stringify(body.tools ?? null) + first;
  const previous = lastPromptByPrefix.get(key);
  lastPromptByPrefix.set(key, promptTokens);
  if (previous === undefined || promptTokens < 1024) return 0;
  return Math.floor(Math.min(previous, promptTokens) / 128) * 128;
}

/** Fake provider: streams a short answer with plausible usage. */
async function fakeProvider(_url: string | URL | Request, init?: RequestInit): Promise<Response> {
  const body = JSON.parse(String(init?.body)) as Msg;
  const promptTokens = estimateTokens(JSON.stringify({ m: body.messages, t: body.tools }));
  const cachedTokens = simulatedCachedTokens(body, promptTokens);
  const chunks = [
    { model: "demo-model", choices: [{ index: 0, delta: { role: "assistant", content: "ok" } }], usage: null },
    {
      model: "demo-model",
      choices: [],
      usage: {
        prompt_tokens: promptTokens,
        completion_tokens: 25,
        total_tokens: promptTokens + 25,
        prompt_tokens_details: { cached_tokens: cachedTokens },
      },
    },
  ];
  const text = chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n";
  return new Response(text, { headers: { "content-type": "text/event-stream" } });
}

const POST = createChatCompletionsHandler({
  // The demo shows a blocked loop, so it opts into enforce (the default is watch-only).
  loopGuard: "enforce",
  fetch: fakeProvider as typeof fetch,
  upstreamBaseUrl: "https://demo.invalid/v1",
  writeTrace,
  guardrails: (input) => checkGuardrails(input),
  schedule: (task) => {
    pending.push(task());
  },
  now: () => Date.now(),
  logError: (m, e) => {
    failedWrites++;
    console.error(`  ! ${m}:`, e instanceof Error ? e.message : e);
  },
});

async function call(agent: string, runId: string, step: number, messages: Msg[], tools?: unknown[]) {
  const res = await POST(
    new Request("http://localhost/api/v1/chat/completions", {
      method: "POST",
      headers: {
        authorization: "Bearer demo-not-a-real-key",
        "content-type": "application/json",
        "x-run-id": runId,
        "x-agent-name": agent,
        "x-step-id": String(step),
      },
      body: JSON.stringify({ model: "demo-model", stream: true, messages, tools }),
    }),
  );
  await res.text();
  return res.status;
}

const tool = (name: string, description: string) => ({
  type: "function",
  function: { name, description, parameters: { type: "object", properties: { input: { type: "string", description } } } },
});
const assistantCall = (id: string, name: string, args: unknown): Msg => ({
  role: "assistant",
  content: null,
  tool_calls: [{ id, type: "function", function: { name, arguments: JSON.stringify(args) } }],
});
const toolResult = (id: string, content: string): Msg => ({ role: "tool", tool_call_id: id, content });

async function healthyRun() {
  const runId = `demo-healthy-${runTag}`;
  const tools = [tool("search_docs", "Search the docs."), tool("read_file", "Read a file.")];
  const m: Msg[] = [
    { role: "system", content: "You are a coding agent. Be brief." },
    { role: "user", content: "Why does the retry test fail?" },
  ];
  await call("demo-healthy", runId, 1, m, tools);
  m.push(assistantCall("h1", "search_docs", { q: "retry policy" }), toolResult("h1", "Retries use exponential backoff, max 3."));
  await call("demo-healthy", runId, 2, m, tools);
  m.push(assistantCall("h2", "read_file", { path: "retry.test.ts" }), toolResult("h2", "expect(attempts).toBe(5)"));
  await call("demo-healthy", runId, 3, m, tools);
  return runId;
}

async function wastefulRun() {
  const runId = `demo-wasteful-${runTag}`;
  // A large MCP-style tool list resent on every call.
  const tools = Array.from({ length: 14 }, (_, i) =>
    tool(`mcp_tool_${i}`, `MCP tool ${i}. `.repeat(40) + "Returns JSON with many optional fields."),
  );
  const m: Msg[] = [
    { role: "system", content: "You are a data agent with many MCP tools." },
    { role: "user", content: "Summarize last week's signups by country." },
  ];
  for (let step = 1; step <= 6; step++) {
    await call("demo-wasteful", runId, step, m, tools);
    const id = `w${step}`;
    m.push(assistantCall(id, `mcp_tool_${step}`, { week: "2026-W48", page: step }));
    m.push(
      toolResult(
        id,
        step % 2 === 0
          ? `Error: upstream timeout after 30s\n${"    at fetchRows (db.ts:42)\n".repeat(25)}`
          : JSON.stringify({ rows: Array.from({ length: 30 }, (_, r) => ({ country: `C${r}`, signups: r * 7 })) }),
      ),
    );
  }
  return runId;
}

async function loopingRun() {
  const runId = `demo-looping-${runTag}`;
  const tools = [tool("deploy", "Deploy a service."), tool("check_status", "Check deploy status.")];
  const m: Msg[] = [
    { role: "system", content: "You are a deploy agent." },
    { role: "user", content: "Deploy the api service to prod." },
  ];
  for (let step = 1; step <= 8; step++) {
    const status = await call("demo-looping", runId, step, m, tools);
    if (status === 422) {
      console.log(`  loop guard stopped the run at step ${step}`);
      break;
    }
    m.push(assistantCall(`d${step}`, "deploy", { service: "api", env: "prod" }));
    m.push(toolResult(`d${step}`, "Error: permission denied for role ci-bot"));
  }
  return runId;
}

async function cacheBreakerRun() {
  const runId = `demo-cachebreaker-${runTag}`;
  const tools = Array.from({ length: 6 }, (_, i) => tool(`lookup_${i}`, "Look something up. ".repeat(30)));
  const history: Msg[] = [{ role: "user", content: "Track the order status every few minutes." }];
  for (let step = 1; step <= 4; step++) {
    // Anti-pattern on purpose: the current time in the system prompt, and
    // the tool order shuffled between calls.
    const system = { role: "system", content: `Now: 2026-12-01T10:0${step}:00Z. ${"Policy text. ".repeat(200)}` };
    const shuffled = step % 2 === 0 ? [...tools].reverse() : tools;
    await call("demo-cachebreaker", runId, step, [system, ...history], shuffled);
    history.push(assistantCall(`k${step}`, "lookup_1", { order: 42 }), toolResult(`k${step}`, `status: in transit (${step})`));
  }
  return runId;
}

async function guardedRun() {
  const runId = `demo-guarded-${runTag}`;
  await getDb()
    .insert(guardrailPolicies)
    .values({ agentName: "demo-guarded", maxStepsPerRun: 3, toolDenylist: ["shell"] })
    .onConflictDoUpdate({ target: guardrailPolicies.agentName, set: { maxStepsPerRun: 3, toolDenylist: ["shell"] } });
  const tools = [tool("search", "Search.")];
  const m: Msg[] = [{ role: "user", content: "Clean up the temp folder." }];
  const denied = await call("demo-guarded", runId, 0, m, [...tools, tool("shell", "Run a shell command.")]);
  console.log(`  offering 'shell' was blocked with HTTP ${denied}`);
  for (let step = 1; step <= 5; step++) {
    const status = await call("demo-guarded", runId, step, m, tools);
    if (status !== 200) {
      console.log(`  step limit stopped the run at step ${step} (HTTP ${status})`);
      break;
    }
    await Promise.all(pending); // let the step be recorded before the next check
    m.push(assistantCall(`g${step}`, "search", { q: `temp files ${step}` }), toolResult(`g${step}`, `found ${step} files`));
  }
  return runId;
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set (expected in .env.local)");
  console.log("Seeding demo runs (no provider calls)...");
  // Clear the 30s policy cache so the demo policy applies immediately.
  clearGuardrailCache();
  for (const run of [healthyRun, wastefulRun, loopingRun, cacheBreakerRun, guardedRun]) {
    const id = await run();
    console.log(`  wrote ${id}`);
  }
  await Promise.all(pending);
  await closeDb();
  if (failedWrites > 0) {
    console.error(`${failedWrites} trace write(s) failed. Check DATABASE_URL and run \`npm run db:migrate\`.`);
    process.exit(1);
  }
  console.log("Done. Start the app with `npm run dev` and open http://localhost:3000");
}

main().catch(async (e) => {
  console.error(e instanceof Error ? e.message : e);
  await closeDb();
  process.exit(1);
});
