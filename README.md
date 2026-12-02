# TokenLens

**For developers running LLM agents who want to see, and cap, where their tokens and money go.**

TokenLens is an OpenAI-compatible proxy plus a dashboard. Point your agent's
base URL at it and it logs every call, explains token waste, flags loops
(and can block them), enforces budgets and tool rules, and checks prompt-cache and RAG behaviour.
Your provider key is forwarded, never stored.

**Live read-only demo:** [tokenlens-demo.vercel.app](https://tokenlens-demo.vercel.app) (no sign-in; real benchmark runs) · [About the project](https://tokenlens-demo.vercel.app/about) · [Findings](docs/FINDINGS.md)

> Status: in development. See [docs/PROGRESS.md](docs/PROGRESS.md) for what
> is built, what is measured, and what is left. No benchmark numbers are
> published yet; every number in this repo will come from a real run.

## What it does differently

General LLM cost dashboards already exist (Helicone, Langfuse, Portkey).
TokenLens focuses on what is specific to agents:

- **Agent waste report**: splits each prompt into tool/MCP schemas, system
  prompt, history, tool output, error text and retrieved chunks, scaled to
  the provider's own token counts, and names the biggest leaks (for example
  the same tool schemas re-sent on every step).
- **Loop circuit breaker**: deterministic checks (repeated call, cycle,
  near-identical outputs, no progress) on the conversation in each request.
  By default it records loops; with `LOOP_GUARD=enforce` (or the request
  header) a looping run is stopped before the call reaches the provider.
  Default is watch-only because our agent benchmark showed blocking also
  stopped agents that were retrying a failing tool and then answered.
- **Guardrails with a human in the loop**: run/agent budgets, step limits,
  tool allow/deny lists, and an approval gate above a spend threshold.
- **Safe semantic cache**: opt-in only, never for tool calls or per-user
  requests, with an offline experiment that measures cost saved vs wrong
  answers before you pick a threshold.
- **Prompt-cache analyzer**: finds timestamps in system prompts, reordered
  tools and other prefix breakers, using the provider's `cached_tokens`.
- **RAG check**: which retrieved chunks the answer used, and PASS/FLAG per
  answer sentence (word-overlap, no LLM judge).
- **Secret detector**: flags API keys, private keys and passwords pasted into
  prompts (kind and location only).

## Use it

```python
from openai import OpenAI

client = OpenAI(
    base_url="https://<your-tokenlens>/api/v1",   # or http://localhost:3000/api/v1
    api_key="sk-...",                              # your OpenAI key, forwarded not stored
    default_headers={"X-Run-Id": "run-42", "X-Agent-Name": "orchestrator"},
)
```

Any OpenAI-compatible provider works: set `OPENAI_BASE_URL` on the server
(for example `https://api.groq.com/openai/v1` for Groq) and send that
provider's key.

Optional headers: `X-Run-Id` (groups calls into a run), `X-Agent-Name`,
`X-Step-Id`, `X-TokenLens-Loop-Guard: enforce|monitor|off`,
`X-TokenLens-Secret-Guard: flag|off`, `X-TokenLens-Semantic-Cache: on`.
The loop-guard header lets a caller choose `enforce` or `monitor` for its own
calls (the operator's `off` cannot be overridden); the secret-guard header
can only relax the server's setting.

Blocked calls return a structured error your agent can handle:
`loop_detected` (422), `budget_exceeded` (402), `step_limit_exceeded`,
`tool_denied`, `approval_required` (403), `secret_detected` (422, block mode).

## Run locally

```bash
npm install
cp apps/web/.env.example apps/web/.env.local   # set DATABASE_URL (+ _UNPOOLED) to a Postgres with pgvector, e.g. Neon
cd apps/web
npm run db:migrate
npm run demo:seed      # optional: synthetic demo-* runs, no provider calls
npm run dev            # http://localhost:3000
```

Prices live in `apps/web/src/proxy/pricing.ts`, each with its source and
date. Groq's gpt-oss models are filled in; other models show as unpriced
($0) until you add them. Deploying: [docs/DEPLOY.md](docs/DEPLOY.md).

## Layout

```
apps/web          Next.js app: dashboard + /api/v1 proxy (Vercel)
packages/core     Pure TypeScript logic: loop detection, waste report,
                  guardrails, cache analysis, RAG and secret checks
evals/            Offline experiments (Python): semantic cache sweep, RAG eval
inference-lab/    vLLM serving benchmarks (GPU, offline)
results/          JSON written by evals and benchmarks, shown in the dashboard
docs/             Handoff, progress tracker, deploy guide
```

## Principles

- The provider's own usage numbers are the ground truth; tokenizer counts
  are only used to split a prompt and are labeled as estimates.
- Deterministic checks over LLM judgment.
- Privacy by default: hashes, counts and kinds are stored, not prompt text.
- Human approval for spend above a threshold.

## What it found on a real agent

smolagents on Groq `openai/gpt-oss-20b`, 48 graded runs ([full write-up](docs/FINDINGS.md)):

- **95%** of input tokens were the same system prompt and tool definitions, resent every call.
- **80%** of output tokens were hidden reasoning.
- **27%** of runs crashed because the provider rejected the model's own tool call.
- **No run looped**, and blocking stopped agents that were retrying a broken tool just before
  they answered correctly. So the loop guard now watches by default, and a double-count bug
  it exposed is fixed.

## Agent benchmark and comparison

- `bench/agents/`: a real open-source agent (smolagents) runs support
  tasks through TokenLens, with the loop guard watching vs enforcing, and
  compared with fixed step caps. Results: `results/agent-bench-*.md` and
  the dashboard's Agent bench page.
- `docs/COMPARISON.md`: what Langfuse, Helicone and OpenRouter's agent SDK
  do, and where TokenLens is narrower or different.

## Tests

```bash
npm test                                            # TypeScript, incl. integration tests on pglite
npm run build && npm run test:e2e -w apps/web       # production build, end to end (BENCH_PYTHON=python with smolagents for the agent test)
pytest evals/semantic_cache evals/rag inference-lab bench/agents -q
BASE_URL=https://<app> npm run smoke:live -w apps/web   # a deployed instance
```

- **Unit and integration**: proxy, loop and waste logic, and database
  queries against in-process Postgres with pgvector (pglite).
- **End to end** (`apps/web/e2e`): the real `next start` build talks
  Postgres wire protocol (pglite-socket, all migrations) and a fake
  OpenAI-compatible provider. Covers auth, streaming and JSON pass-through,
  provider errors, loops, step limits, tool deny lists, the approval flow,
  secrets, RAG, the semantic cache, every page, 25 concurrent streams, and
  demo mode.
- **Stream stress**: the same provider bytes under ~900 random chunk splits
  (emoji and Hindi split mid-character, CRLF, comments) must reach the
  client byte-exact and give the same trace.

CI runs both on every push ([.github/workflows/ci.yml](.github/workflows/ci.yml)).
