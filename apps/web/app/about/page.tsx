import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Metadata } from "next";
import Link from "next/link";
import { type AgentBenchReport, parseAgentBenchReport, resentShare } from "../../src/lib/agent-bench";
import { isDemoReadOnly } from "../../src/lib/auth";

// Public page (no password, no database): what TokenLens is, what it
// found, and how it is tested. Safe to link from a resume.
export const metadata: Metadata = {
  title: "About TokenLens",
  description: "An OpenAI-compatible proxy that shows where AI agents waste tokens and money, and flags agents that are stuck in a loop.",
};

const REPO = "https://github.com/vvXranjan/tokenlens";

const CATCHES = [
  ["Loop guard", "Spots an agent repeating the same tool call, cycling between steps, or making no progress. Records it by default; in enforce mode it returns 422 before the next call is billed."],
  ["Waste report", "Per run: which tokens were repeated context, oversized tool output, retries, or reasoning, with the dollar cost of each."],
  ["Guardrails", "Per-agent budgets, step limits, tool allow and deny lists, and a human approval gate for expensive runs."],
  ["Secret detector", "Flags API keys, private keys and database passwords pasted into prompts. Stores the kind of secret, never the secret."],
  ["Prompt cache check", "Shows whether a run's prompts share a stable prefix, which decides if provider prompt caching can work at all."],
  ["RAG check", "For each retrieved chunk: did the answer use it? Unused chunks are tokens paid for nothing."],
];

const FINDINGS = [
  ["91% of output was hidden reasoning", "Asked for a 5-word answer, openai/gpt-oss-20b on Groq used 169 output tokens; 153 were reasoning. Measured through the live deployment."],
  ["Semantic caching has no safe threshold here", "On 100 hand-labelled question pairs, look-alike questions score as similar as true repeats. At 0.95 (MiniLM), 11 of 50 repeats were served but 15 of 50 look-alikes got a wrong cached answer. A second model (bge-small) did no better. So the cache ships off by default."],
];

const TESTING = [
  "Unit and integration tests for the proxy, the loop and waste logic, and the database queries, run against a real in-process Postgres with pgvector.",
  "End-to-end tests start the production build against a real Postgres wire protocol and a fake provider, then push full agent flows through over HTTP: streaming, errors, loops, budgets, approvals, secrets, RAG, cache, and 25 concurrent streams.",
  "A real open-source agent (smolagents) is tested through the production build, including its text-encoded tool calls.",
  "Stream stress tests replay the same provider bytes under hundreds of random chunk splits, including emoji and Hindi text split mid-character and CRLF line endings.",
  "CI runs all of it on every push.",
];

// Read at build time (this page is static); scripts/sync-results.mjs copies
// results/*.json into public/results before every build.
function latestAgentBench(): AgentBenchReport | null {
  try {
    return parseAgentBenchReport(JSON.parse(readFileSync(join(process.cwd(), "public/results/agent-bench.json"), "utf8")));
  } catch {
    return null;
  }
}

export default function AboutPage() {
  const demoUrl = process.env.DEMO_URL || "https://tokenlens-demo.vercel.app";
  const bench = latestAgentBench();
  return (
    <article className="about">
      <h1>TokenLens</h1>
      <p className="sub">
        An agent cost and waste auditor. Point any OpenAI-compatible agent at it by changing one URL. It records every call,
        shows where the tokens went, and flags agents that are stuck in a loop.
      </p>
      <p className="about-links">
        <a href={REPO}>Source on GitHub</a>
        {isDemoReadOnly() ? <Link href="/">Open the demo dashboard</Link> : demoUrl ? <a href={demoUrl}>Open the read-only demo</a> : null}
      </p>

      <h2>The problem</h2>
      <p>
        Agents fail expensively. They retry the same broken tool call, carry the whole conversation into every step, and
        spend most of their output on reasoning nobody reads. Provider bills show the total, not the cause.
      </p>

      <h2>What it catches</h2>
      <div className="about-grid">
        {CATCHES.map(([title, text]) => (
          <div className="tile" key={title}>
            <strong>{title}</strong>
            <p>{text}</p>
          </div>
        ))}
      </div>

      <h2>What it found</h2>
      {FINDINGS.map(([title, text]) => (
        <div className="leak" key={title}>
          <div className="head">{title}</div>
          <p>{text}</p>
        </div>
      ))}

      {bench && (
        <>
          <h2>Measured on a real agent</h2>
          <p>
            An open-source agent (smolagents) ran {bench.runs} support tasks on {bench.model} through TokenLens, some with a broken tool.{" "}
            {resentShare(bench)}% of input tokens were instructions and tool definitions sent again on every call, and{" "}
            {bench.breakdown.reasoningPercentOfOutput}% of output was reasoning.{" "}
            {bench.guard.runawayRuns > 0
              ? `${bench.guard.runawayRuns} runs looped; the loop guard caught ${bench.guard.caught} with ${bench.guard.falseAlarms} false alarm(s).`
              : `No run looped on this model, and the loop guard raised ${bench.guard.falseAlarms} false alarm(s): an honest negative result, and a reason to tune it.`}{" "}
            <a href={`${REPO}/blob/main/results/agent-bench-${bench.tag}.md`}>Full results</a>
          </p>
        </>
      )}

      <h2>How it compares</h2>
      <p>
        Langfuse and Helicone are broader and more mature: tracing, evals, prompt management, caching, rate limits. TokenLens is narrower.
        It reads each agent&apos;s conversation on the way through and acts on it: it can stop a looping run before the next call is billed, and it
        splits every call&apos;s tokens into resent instructions, tool definitions, history, tool output and retries, so you can see which part of
        a run is waste. It also understands agent frameworks that hide tool calls in plain text, such as smolagents.{" "}
        <a href={`${REPO}/blob/main/docs/COMPARISON.md`}>Detailed comparison</a>
      </p>

      <h2>How it works</h2>
      <pre>{`agent  ──►  TokenLens /api/v1/chat/completions  ──►  provider (Groq, OpenAI, ...)
              │  checks: loop guard, secrets, guardrails
              │  streams the answer back unchanged
              └─ after the response: trace to Postgres ──► dashboard`}</pre>
      <p className="note">
        Privacy by default: prompts are stored as hashes and token counts, not text. Money is stored as integer micro-dollars.
        Checks are deterministic rules, not an LLM judging another LLM.
      </p>

      <h2>How it is tested</h2>
      <ul>
        {TESTING.map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>

      <h2>Stack</h2>
      <p>
        Next.js 16 and React 19, TypeScript, Postgres (Neon) with Drizzle and pgvector, Vercel. Python for the cache sweep, the
        RAG evaluator and the inference lab.
      </p>

      <p className="note">Built by Vaibhav (<a href="https://github.com/vvXranjan">@vvXranjan</a>).</p>
    </article>
  );
}
