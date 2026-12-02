# TokenLens progress tracker

Single place for what is built, what is measured, and what is left.
Update it whenever something changes status. Last updated: **2026-12-02**.

## Overall: ~83%

| Part | Weight | Score | Contribution |
|---|---|---|---|
| A. Build (product features from the handoff plan) | 50% | 15 / 15 = 100% | 50% |
| B. Proof (the "10/10" success criteria) | 50% | 5.25 / 8 = 66% | 33% |
| **Total** | | | **~83%** |

How it is scored: each item is 1 (done), 0.5 (partly done) or 0.25 (only
prepared, e.g. a draft or a harness with no results yet). Build and proof
weigh the same, because a portfolio project needs both working code and
evidence that it works.

> Calibration note: on 2026-12-01 (afternoon) I estimated "55% overall"
> without a method. Scored with this table, that point was about **40%**
> (Build 68%, Proof 13%). So today's real gain is about 30 points.

Most of the remaining ~30% needs you: accounts (GitHub, Vercel), a GPU,
real agent runs, and people.

## A. Build

| # | Feature | Status | Where |
|---|---|---|---|
| 1 | Streaming OpenAI-compatible proxy, BYOK, trace logging | ✅ | `apps/web/src/proxy` |
| 2 | Postgres schema + migrations (Neon) | ✅ | `apps/web/src/db`, `drizzle/` |
| 3 | Overview dashboard | ✅ | `app/page.tsx` |
| 4 | Waste report (token split by source, leaks) | ✅ | `packages/core/src/waste.ts` |
| 5 | Loop detection + circuit breaker | ✅ | `packages/core/src/loop.ts` |
| 6 | Guardrails: budgets, step limits, tool lists, human approval | ✅ | `packages/core/src/guardrails.ts`, `/guardrails`, `/approvals` |
| 7 | Prompt-cache analyzer | ✅ | `packages/core/src/cache.ts` |
| 8 | Semantic cache (opt-in) + threshold experiment | ✅ | `src/semantic-cache`, `evals/semantic_cache`, `/cache-lab` |
| 9 | RAG evaluation (live + offline) | ✅ | `packages/core/src/rag.ts`, `evals/rag`, `/rag` |
| 10 | Inference Tradeoff Lab harness + page | ✅ | `inference-lab/`, `/inference-lab` |
| 11 | Secret detector | ✅ | `packages/core/src/secrets.ts` |
| 12 | Privacy by default (hashes, no prompt text, key never stored) | ✅ | throughout |
| 13 | Demo mode | ✅ | `DEMO_READONLY=1`; demo database holds 48 real smolagents runs (b2, b3) plus a few synthetic `demo-*` runs |
| 14 | Dashboard pages (overview, waste, cache lab, incidents, RAG, guardrails, inference) | ✅ | `apps/web/app` |
| 15 | Complete cost accounting (incl. semantic-cache embedding calls) | ✅ | `handler.ts` |
| – | Anthropic-compatible route | ⏸ optional | not started; handoff says OpenAI first |

## B. Proof (success criteria)

| # | Criterion | Status | What's needed |
|---|---|---|---|
| 1 | Tests | ✅ 1 | 326 tests: 170 web (incl. pglite integration and stream stress), 108 core, 28 Python, 20 end-to-end against the production build (incl. a real smolagents agent) |
| 2 | CI | ✅ 1 | Green on first push (run #1, 42 s): [Actions](https://github.com/vvXranjan/tokenlens/actions) |
| 3 | README + who it's for | ✅ 1 | `README.md` |
| 4 | Live demo link | ✅ 1 | Public read-only demo: https://tokenlens-demo.vercel.app (no sign-in), plus `/about` on both instances |
| 5 | 60-second video | 🟡 0.25 | Script in `docs/LAUNCH.md`; needs recording with real runs |
| 6 | Benchmark table with real numbers | 🟡 0.75 | Semantic cache sweep and real-agent benchmark done (`docs/FINDINGS.md`); inference lab (GPU) still to run |
| 7 | 3–5 real users + feedback | ❌ 0 | Plan + questions in `docs/LAUNCH.md` |
| 8 | Blog / LinkedIn write-up | 🟡 0.25 | Draft in `docs/LAUNCH.md`; needs real numbers |

## Timeline

| Date | What happened |
|---|---|
| 2026-11-19 | Handoff doc; repo skeleton; Next.js + Drizzle scaffold; schema for runs, requests, segments, tool calls, incidents, budgets |
| 2026-11-20 | Neon project created; runs index; spend reconciliation (Redis vs Postgres) |
| 2026-12-01 | DB setup fixed (unpooled migrations, channel binding); streaming proxy; loop detection |
| 2026-12-01 | Week 2: loop guard in proxy, waste report, dashboard; demo seed |
| 2026-12-01 | Week 3: guardrails, approvals, dashboard password, prompt-cache analyzer |
| 2026-12-01 | Week 4: semantic cache experiment + Cache lab, opt-in semantic cache |
| 2026-12-01 | Bug found via demo: run-level guardrails never fired (SQL); fixed, real-Postgres tests added; incident labels fixed |
| 2026-12-01 | Week 5: secret detector, RAG eval, inference lab harness; CI, README, deploy guide, demo mode |
| 2026-12-01 | Public repo github.com/vvXranjan/tokenlens; CI green on first run; Groq-style `x_groq.usage` supported |
| 2026-12-01 | First real call through TokenLens (Groq, openai/gpt-oss-20b): 78 input, 186 output tokens, 170 of them reasoning (91%) for a 5-word answer; cost $0.000062. Reasoning share added to the dashboard |
| 2026-12-02 | Public read-only demo live at tokenlens-demo.vercel.app (separate Vercel project, Neon `demo` branch, `DEMO_READONLY=1`) |
| 2026-12-02 | Real agent benchmark done: 48 smolagents runs on Groq (b2, b3). 95% of input = resent system prompt + tool definitions; 80% of output = reasoning; 27% of runs crashed on provider tool-call rejections; no loops, and blocking hurt, so the loop guard now watches by default; cycle double-count bug fixed. `docs/FINDINGS.md` |
| 2026-12-01 | Agent benchmark ready: smolagents (real open-source framework) through TokenLens, 12 tasks incl. broken tools, monitor vs enforce, compared with step caps; report + Agent bench page. Found smolagents hides tool calls in chat text; TokenLens now parses it (loop guard sees repeated calls, tool errors count as retries). Groq prices sourced, cached-input rate added. `docs/COMPARISON.md`. Real run pending (needs your Groq key) |
| 2026-12-01 | Regression pass: end-to-end suite (production build + Postgres wire protocol + fake provider, 19 tests), stream stress tests (~900 random chunkings), live smoke script. Fixed: error logs dropped the database's real reason; added `DATABASE_POOL_MAX`. Public `/about` page for recruiters |
| 2026-12-01 | Deployed to Vercel (US East, next to Neon); live API verified with a real Groq call |
| 2026-12-01 | Semantic cache sweep run on Mac: no safe threshold with all-MiniLM-L6-v2 |
| 2026-12-01 | UI: parallel queries (one DB round trip per page), loading placeholders, daily input-token chart (fresh vs cached), grouped nav with active page |

## Next steps (in order)

| # | Step | Who | Moves |
|---|---|---|---|
| 1 | ~~Push to GitHub, confirm CI is green~~ ✅ done 2026-12-01 | You | B2 → 1 |
| 2 | ~~Fill `pricing.ts`~~ ✅ Groq prices from price trackers, cached rate added; glance at console.groq.com once | You | costs real |
| 3 | ~~Run the semantic cache sweep~~ ✅ done 2026-12-01 | You | B6 → 0.5 |
| 4 | ~~Deploy own instance~~ ✅ 2026-12-01; public read-only demo still to do | You (+ me for fixes) | B4 → 1 |
| 5 | ~~Run the agent benchmark~~ ✅ 2026-12-02, 48 runs, `docs/FINDINGS.md` | You + me | A13 → 1, B6 up, demo shows real data |
| 6 | Inference lab on a free GPU (Colab/Kaggle) | You | B6 → 1 |
| 7 | Record the video, publish the write-up with real numbers | You | B5, B8 → 1 |
| 8 | Get 3–5 users and their feedback | You | B7 → 1 |
| – | Anthropic route (optional) | Me | extra |

Deploying (step 4) takes the total to about **78–80%**.

## Real measurements so far

| Date | What | Result | Source |
|---|---|---|---|
| 2026-12-01 | One call, Groq `openai/gpt-oss-20b`, "Say hi in 5 words." | 186 output tokens, 170 reasoning (91%); $0.000062 at listed prices | run `groq-test-1` (local) |
| 2026-12-01 | Same prompt through the live Vercel deployment | 169 output tokens, 153 reasoning (91%) | run `vercel-test-1` (production) |
| 2026-12-01 | Semantic cache sweep, `all-MiniLM-L6-v2`, 100 hand-labeled pairs (50 repeats, 50 near-misses) | No safe threshold. At 0.90: 20/50 repeats served, 22/50 near-misses answered wrongly; at 0.95: 11/50 vs 15/50; at 0.99: 3/50 vs 6/50 (67% of cache answers wrong). Median similarity 0.88 repeats vs 0.87 near-misses. Direction swaps ("USD to EUR" vs "EUR to USD") score 0.99+ | `results/semantic-cache-sweep.json` |
| 2026-12-01 | Same sweep, `BAAI/bge-small-en-v1.5` | Also no safe threshold. Best at 0.95: 18/50 repeats served vs 14/50 near-misses wrong (44% of cache answers wrong); median 0.93 vs 0.92 | `results/semantic-cache-sweep-bge.json` |

One call is an anecdote, not a benchmark. Use it to pick what to measure
properly (reasoning share across many real agent calls).

## Speed notes

- Locally, most delay is distance: Neon is in US East, you are in India,
  so each query is a long round trip. Pages now run their queries in
  parallel. On Vercel (US East) next to Neon this mostly disappears.
- Neon's free plan pauses an idle database; the first page after a break
  waits for it to wake.
- `npm run dev` compiles each page on first visit; `npm run build && npm start`
  shows real speed.

## Known limits (keep honest)

- Token splits per segment are estimates (~4 chars/token), scaled to the
  provider's real totals.
- Loop guard only sees history the agent re-sends.
- Budgets use recorded spend; a run can overshoot by the call in flight;
  unpriced calls count as $0.
- RAG check is word overlap, not a judge; misses paraphrased support.
- Semantic cache pairs are hand-written and adversarial (worst case).
- A bad run id shows the not-found page with HTTP 200, not 404: the
  loading screen streams the page before the run is looked up (Next.js
  behaviour). The page is marked noindex.
- The e2e suite runs the app with one database connection, because
  pglite-socket serves all connections from one session.
- `/about` is a static page: `DEMO_READONLY` and `DEMO_URL` are read at
  build time there, so redeploy after changing them.
