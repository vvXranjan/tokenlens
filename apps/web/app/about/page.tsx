import type { Metadata } from "next";
import Link from "next/link";
import { isDemoReadOnly } from "../../src/lib/auth";

// Public page (no password, no database): what TokenLens is, what it
// found, and how it is tested. Safe to link from a resume.
export const metadata: Metadata = {
  title: "About TokenLens",
  description: "An OpenAI-compatible proxy that shows where AI agents waste tokens and money, and stops loops before they cost more.",
};

const REPO = "https://github.com/vvXranjan/tokenlens";

const CATCHES = [
  ["Loop guard", "Spots an agent repeating the same tool call, cycling between steps, or making no progress, and returns 422 before the next call is billed."],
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
  "Stream stress tests replay the same provider bytes under hundreds of random chunk splits, including emoji and Hindi text split mid-character and CRLF line endings.",
  "CI runs all of it on every push.",
];

export default function AboutPage() {
  const demoUrl = process.env.DEMO_URL;
  return (
    <article className="about">
      <h1>TokenLens</h1>
      <p className="sub">
        An agent cost and waste auditor. Point any OpenAI-compatible agent at it by changing one URL. It records every call,
        shows where the tokens went, and stops runaway loops before they cost more.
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
