#!/usr/bin/env node
// Smoke test for a deployed TokenLens. Read-only unless a provider key is
// given. Usage:
//   BASE_URL=https://your-app.vercel.app node scripts/smoke-live.mjs
//   + DASHBOARD_PASSWORD=...   to check the dashboard pages
//   + SMOKE_API_KEY=gsk_...    to send one real call (costs a fraction of a cent)
//   + SMOKE_MODEL=openai/gpt-oss-20b
// The key is read from the environment and never printed.
const base = (process.env.BASE_URL ?? "").replace(/\/$/, "");
if (!base) {
  console.error("Set BASE_URL, e.g. BASE_URL=https://your-app.vercel.app");
  process.exit(2);
}
const results = [];
async function check(name, fn) {
  try {
    await fn();
    results.push([true, name]);
  } catch (e) {
    results.push([false, `${name}: ${e.message}`]);
  }
}
const expect = (cond, msg) => {
  if (!cond) throw new Error(msg);
};
const api = (body, headers = {}) =>
  fetch(`${base}/api/v1/chat/completions`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

await check("About page is public", async () => {
  const r = await fetch(`${base}/about`);
  expect(r.status === 200, `status ${r.status}${r.status === 401 ? " (Vercel Deployment Protection may be on)" : ""}`);
  expect(/waste auditor/i.test(await r.text()), "unexpected content");
});

const home = await fetch(base);
const demo = home.status === 200 && /Read-only demo/.test(await home.text());
console.log(`Mode: ${demo ? "read-only demo" : "private dashboard"}`);

if (demo) {
  await check("Demo refuses to proxy", async () => {
    const r = await api({ model: "x", messages: [] }, { authorization: "Bearer x" });
    expect(r.status === 403, `status ${r.status}`);
  });
  for (const p of ["/incidents", "/guardrails", "/cache-lab", "/rag", "/inference-lab"]) {
    await check(`Demo page ${p}`, async () => expect((await fetch(base + p)).status === 200, "not 200"));
  }
} else {
  await check("Dashboard asks for a password", async () => expect(home.status === 401, `status ${home.status}`));
  await check("API refuses calls without a key", async () => {
    const r = await api({});
    expect(r.status === 401, `status ${r.status}`);
    expect((await r.json()).error?.code === "missing_api_key", "wrong error code");
  });
  if (process.env.DASHBOARD_PASSWORD) {
    const auth = { authorization: `Basic ${Buffer.from(`smoke:${process.env.DASHBOARD_PASSWORD}`).toString("base64")}` };
    for (const p of ["/", "/incidents", "/approvals", "/guardrails", "/cache-lab", "/rag", "/inference-lab"]) {
      await check(`Page ${p}`, async () => {
        const r = await fetch(base + p, { headers: auth });
        expect(r.status === 200, `status ${r.status}`);
        expect(!/Could not load/.test(await r.text()), "page shows a database error");
      });
    }
  }
  if (process.env.SMOKE_API_KEY) {
    const key = { authorization: `Bearer ${process.env.SMOKE_API_KEY}` };
    const model = process.env.SMOKE_MODEL ?? "openai/gpt-oss-20b";
    const runId = `smoke-${Date.now()}`;
    await check("Streaming call goes through", async () => {
      const r = await api({ model, stream: true, messages: [{ role: "user", content: "Reply with the word ok." }] }, { ...key, "x-run-id": runId, "x-agent-name": "smoke" });
      expect(r.status === 200, `status ${r.status}`);
      expect((await r.text()).trimEnd().endsWith("data: [DONE]"), "stream did not finish");
    });
    await check("Loop guard blocks a looping run (no provider call)", async () => {
      const messages = [{ role: "user", content: "deploy" }];
      for (let i = 0; i < 4; i++) {
        messages.push(
          { role: "assistant", content: null, tool_calls: [{ id: `c${i}`, type: "function", function: { name: "deploy", arguments: "{}" } }] },
          { role: "tool", tool_call_id: `c${i}`, content: "Error: denied" },
        );
      }
      const r = await api({ model, messages }, { ...key, "x-run-id": `${runId}-loop`, "x-agent-name": "smoke", "x-tokenlens-loop-guard": "enforce" });
      expect(r.status === 422, `status ${r.status}`);
    });
    console.log(`Look for run ${runId} on the dashboard.`);
  }
}

for (const [ok, name] of results) console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
const failed = results.filter(([ok]) => !ok).length;
console.log(failed ? `\n${failed} check(s) failed.` : `\nAll ${results.length} checks passed.`);
process.exit(failed ? 1 : 0);
