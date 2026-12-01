# TokenLens

Agent cost and waste auditor: an OpenAI-compatible proxy plus a dashboard.
Full context is in docs/HANDOFF.md. Read it before starting any task.
Status, timeline and next steps are in docs/PROGRESS.md. Update it whenever a feature or criterion changes status.

## Rules
- Never invent benchmark numbers, pricing, or provider limits. Check current docs.
- Small, working, testable steps. Every module ships with tests.
- Deterministic checks over LLM judgment.
- Never store API keys. Store hashes and metadata by default, not full prompts.
- Push toward the differentiators: agent waste (MCP schema overhead), safe semantic cache, loop detection.

## Layout
- apps/web: Next.js App Router (dashboard + /api/v1 proxy), deployed on Vercel
- packages/core: pure TS logic, no I/O: loop detection (loop.ts, steps.ts), prompt segmenting (segments.ts), waste report (waste.ts), guardrail decisions (guardrails.ts), prompt-cache analysis (cache.ts)
- apps/web/src/guardrails: loads policy + run spend from Postgres for each call (load.ts)
- apps/web/proxy.ts: Basic auth (DASHBOARD_PASSWORD) on everything except /api/v1
- apps/web/src/proxy: the proxy (handler.ts), pricing table (pricing.ts, ships empty on purpose), trace writer (trace.ts)
- apps/web/scripts/seed-demo.ts: `npm run demo:seed` writes synthetic demo-* runs through the real handler (no provider calls)
- evals/semantic_cache: Python threshold sweep (pairs.jsonl, sweep.py); writes results/semantic-cache-sweep.json for /cache-lab
- apps/web/src/semantic-cache: pgvector store + embedding call for the opt-in semantic cache
- inference-lab: Python vLLM benchmarks (run_matrix.py, configs.json)
- evals/rag: offline retrieval eval; docs/DEPLOY.md, docs/LAUNCH.md
- results: JSON outputs rendered by the app
