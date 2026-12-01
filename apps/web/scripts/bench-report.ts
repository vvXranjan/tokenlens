/**
 * Report for an agent benchmark batch (bench/agents/run_bench.py).
 * Joins the runner's graded outcomes with TokenLens' own traces and writes
 * results/agent-bench-<tag>.json and .md.
 *
 *   npm run bench:report -- --tag b1        (from apps/web, reads .env.local)
 */
import { readFileSync, writeFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { closeDb, getDb } from "../src/db/client";
import {
  type BenchCall,
  type BenchOutcome,
  type BenchRun,
  groupSummary,
  loopGuardCounterfactual,
  renderMarkdown,
  stepCapBaseline,
  tokenBreakdown,
} from "../src/lib/agent-bench";

try {
  process.loadEnvFile(".env.local");
} catch {
  // DATABASE_URL may already be set.
}

const tag = process.argv[process.argv.indexOf("--tag") + 1];
if (!tag || !/^[a-z0-9-]+$/.test(tag)) {
  console.error("Usage: npm run bench:report -- --tag <tag>");
  process.exit(2);
}

const outcomes: BenchOutcome[] = readFileSync(`../../bench/agents/out/${tag}.jsonl`, "utf8")
  .split("\n")
  .filter((l) => l.trim())
  .map((l) => JSON.parse(l));
const ids = outcomes.map((o) => o.run_id);
const db = getDb();

// Calls the provider actually served or failed (blocked calls never left TokenLens).
// A loop incident is written in the same transaction as the call it flagged,
// so equal created_at ties them together.
const callRows = await db.execute<{
  external_run_id: string;
  input: number | null;
  output: number | null;
  reasoning: number | null;
  cost: string;
  flagged: boolean;
}>(sql`
  select ru.external_run_id, r.provider_input_tokens as input, r.provider_output_tokens as output,
         r.provider_reasoning_tokens as reasoning, r.cost_micro_usd as cost,
         exists (select 1 from incidents i where i.run_id = r.run_id and i.type = 'loop_detected' and i.created_at = r.created_at) as flagged
  from requests r join runs ru on ru.id = r.run_id
  where ru.external_run_id in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)}) and r.status in ('ok', 'error')
  order by ru.external_run_id, r.created_at`);

const segRows = await db.execute<{ type: string; tokens: string }>(sql`
  select s.segment_type as type, sum(s.estimated_token_count) as tokens
  from token_segments s join requests r on r.id = s.request_id join runs ru on ru.id = r.run_id
  where ru.external_run_id in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)}) and r.status = 'ok'
  group by s.segment_type`);

const callsByRun = new Map<string, BenchCall[]>();
for (const row of callRows.rows) {
  const c: BenchCall = {
    inputTokens: row.input ?? 0,
    outputTokens: row.output ?? 0,
    reasoningTokens: row.reasoning ?? 0,
    costMicroUsd: Number(row.cost),
    loopFlagged: row.flagged,
  };
  callsByRun.set(row.external_run_id, [...(callsByRun.get(row.external_run_id) ?? []), c]);
}
const runs: BenchRun[] = outcomes.map((o) => ({ ...o, calls: callsByRun.get(o.run_id) ?? [] }));
const missing = runs.filter((r) => r.calls.length === 0 && r.ended !== "stopped_by_tokenlens").length;

const report = {
  tag,
  model: [...new Set(outcomes.map((o) => o.model))].join(", "),
  generatedAt: new Date().toISOString(),
  runs: runs.length,
  runsWithoutTrace: missing,
  breakdown: tokenBreakdown(
    segRows.rows.map((s) => ({ type: s.type, tokens: Number(s.tokens) })),
    runs.flatMap((r) => r.calls),
  ),
  groups: groupSummary(runs),
  guard: loopGuardCounterfactual(runs),
  caps: stepCapBaseline(runs),
  perRun: runs.map(({ calls, ...o }) => ({ ...o, calls: calls.length, loopFlaggedAt: calls.findIndex((c) => c.loopFlagged) + 1 || null })),
};
const md = renderMarkdown(report) + (missing ? `\n${missing} run(s) had no trace in the database; check DATABASE_URL.\n` : "");
const json = `${JSON.stringify({ schema: 1, ...report }, null, 2)}\n`;
writeFileSync(`../../results/agent-bench-${tag}.json`, json);
// The dashboard's Agent bench page and /about read the latest batch from here.
writeFileSync("../../results/agent-bench.json", json);
writeFileSync(`../../results/agent-bench-${tag}.md`, md);
console.log(md);
console.log(`Wrote results/agent-bench-${tag}.json and .md`);
await closeDb();
