TokenLens: Claude Context Handoff
Paste this whole document at the start of a new Claude chat or Claude Code session so it knows what we are building, why, and what has already been decided.

1. About me (the builder)
	•	Name / handle: Vaibhav Vikas Ranjan, GitHub vvXranjan. Based in India (IST).
	•	Role: AI Engineer and agentic systems builder.
	•	Stack I know: Python, FastAPI, LangGraph, LangChain, Agno, FastMCP, Kafka, Docker, PostgreSQL, ChromaDB, Pytest, GitHub Actions, MLflow. Also JavaScript/HTML/CSS at a basic level, plus scikit-learn, XGBoost, SHAP, PatchCore.
	•	My philosophy: AI that is grounded, verifiable, and human-gated rather than just impressive in a demo. The LLM is never the source of truth.
	•	Existing projects (for style reference):
	•	CFR Compliance Checker (MCP retrieval, deterministic rules, LLM reasoning, evidence verification, human review)
	•	Incident Response Engine (Kafka, z-score and LOF anomaly gate, MCP diagnostics, Slack/FastAPI human approval)
	•	Multi-Agent Orchestrator (GitHub Issue to verified PR, with Docker sandbox and approval gate)
	•	Smart ATS (LangGraph, RAG, MCP)
	•	Telco Churn (XGBoost + SHAP, every LLM claim verified deterministically as PASS/FLAG)
	•	Welding Anomaly Detection PoC (PatchCore, provenance-gated RAG, MCP tools)
	•	Known gap: my repos show strong engineering but no real users or measurable benchmarks yet. This project is meant to fix that.
2. What we are building
TokenLens is an agent cost and waste auditor. It is an OpenAI/Anthropic-compatible proxy plus a dashboard. A developer points their agent's base URL at TokenLens. TokenLens then:
	•	Logs every request: tokens, cost, latency, tool calls.
	•	Explains where tokens and money are wasted (the "waste report").
	•	Analyzes prompt-cache behavior and suggests better prompt layouts.
	•	Provides a safe semantic cache and shows the tradeoff between cost saved and wrong answers returned.
	•	Evaluates RAG quality and finds retrieved chunks that cost tokens but never influence the answer.
	•	Enforces guardrails: spend caps, step limits, tool allowlists, human approval above a cost threshold.
	•	Detects infinite or unproductive loops and trips a circuit breaker.
A companion piece, the Inference Tradeoff Lab, benchmarks KV cache management, speculative decoding, and quantization on vLLM with a small open model. It runs offline on a GPU and its results are shown as static pages in the app.
Why this project
	•	It covers my chosen topics in one coherent product: prompt caching, semantic caching tradeoffs, KV cache management, speculative decoding vs quantization, RAG evaluation, cost monitoring, hidden token leaks, agent guardrails, infinite loop detection.
	•	It should be a portfolio piece with measured results and a live demo, and possibly the seed of a real startup in AI cost and reliability tooling.
Honest positioning
General LLM cost tracking is already crowded (for example Helicone, Langfuse, Portkey). TokenLens must differentiate on:
	•	Agent-specific waste, especially MCP tool-schema overhead resent on every call, bloated history, retries, and failed tool output pasted back into context.
	•	Safe semantic caching, with a measured cost-saved vs wrong-answer-rate curve.
	•	Loop detection and circuit breaking for agents.
If it ends up as just another dashboard, it has failed. Always push toward these differentiators.
3. Deployment decision: Vercel
The dashboard and proxy go on Vercel (Next.js App Router). Constraints that shape the design:
	•	No GPU, no persistent disk, and serverless execution time limits. Check current Vercel limits before relying on any specific number.
	•	Therefore heavy work runs offline: GPU benchmarks (vLLM), the semantic cache threshold sweep, and RAG evals run locally, in GitHub Actions, or on a rented/free GPU. Results are saved as JSON and rendered in the app.
	•	The proxy must stream responses through while counting tokens, so keep the function lightweight.
Planned infrastructure
Piece
Choice
Dashboard + API routes
Next.js (App Router) on Vercel
Trace storage
Postgres (Neon or Supabase)
Counters, budgets, loop-detection state
Redis (Upstash)
Semantic cache embeddings
pgvector or Upstash Vector
Offline evals and benchmarks
Python scripts (my strongest language), results exported as JSON
GPU benchmarks
vLLM on a rented or free GPU, small open model (1B to 8B)
I have not yet confirmed GPU access. Plan the inference part so it can run on free-tier notebooks if needed.
4. Product design
4.1 Request flow
	•	The agent calls POST /api/v1/chat/completions (OpenAI-compatible) and optionally an Anthropic-compatible route.
	•	Optional headers: X-Run-Id (groups calls into one agent run), X-Agent-Name, X-Step-Id.
	•	TokenLens checks guardrails (budget, step limit, tool allowlist, loop state) before forwarding.
	•	It optionally checks the semantic cache.
	•	It forwards to the real provider using the caller's own key (bring-your-own-key, never stored).
	•	It streams the response back while counting tokens from the provider's usage fields.
	•	After the response, it writes a trace record and updates run state in Redis.
4.2 Waste report (hidden token leaks)
Split each prompt into segments and attribute tokens to each:
	•	system prompt
	•	tool/MCP schemas (resent every call)
	•	conversation history
	•	retrieved RAG chunks
	•	tool outputs
	•	retries and error text
	•	reasoning tokens (where the provider reports them)
Use the provider's real usage numbers as ground truth and a tokenizer only to split the prompt into segments. Highlight the biggest leaks and estimate savings. Mark estimates clearly as estimates.
4.3 Prompt-cache analyzer
Detect patterns that break provider prompt caching, such as:
	•	timestamps, request IDs, or user-specific data early in the prompt
	•	reordered or changing tool lists
	•	dynamic content placed before static content
Report cache hit rate where the provider exposes it, and suggest a reordered layout (static prefix first, dynamic content last). Provider caching rules (minimum prefix length, TTL, pricing) change over time, so verify against current provider docs instead of hard-coding assumptions.
4.4 Semantic cache with tradeoff analysis
	•	Embed the request, look up similar earlier requests, and return the cached answer above a similarity threshold.
	•	Key risk: a semantic cache can return a confident but wrong answer for a question that looks similar but differs in an important detail.
	•	Offline experiment: build a labeled set of query pairs (truly equivalent vs. superficially similar but different), sweep the threshold, and plot cost saved vs. wrong-answer rate. This chart is a headline result.
	•	Make the cache opt-in per route, with safety defaults (high threshold, never cache tool-calling or personalized requests).
4.5 RAG evaluation
Track retrieval recall, context precision, and faithfulness. Flag retrieved chunks that were paid for in tokens but not used in the answer. Consider reusing my evidence-verification approach (PASS/FLAG per claim) for faithfulness.
4.6 Guardrails
	•	Per-run and per-agent spend caps.
	•	Step limits per run.
	•	Tool allowlists and denylists.
	•	Human approval required above a cost or risk threshold (this matches my human-gated philosophy).
	•	Clear, structured error responses when a guardrail blocks a call, so the agent can handle it.
4.7 Loop detection
Signals, combined into a score with a circuit breaker:
	•	repeated tool call with the same tool name and normalized arguments inside a sliding window
	•	cyclic state: repeating hashes of (tool, args, result)
	•	near-identical consecutive outputs (embedding or fuzzy similarity)
	•	no-progress streak: many steps with no new information or state change
On trip: stop the run, return a clear message, and log an incident with the repeated pattern so it appears in the dashboard.
4.8 Privacy
By default store hashes, token counts, and metadata, not full prompts. Full prompt logging is opt-in. API keys are never stored. This also ties into the "hidden token leak" theme in the data-exposure sense (secrets or PII accidentally sent in prompts); consider a simple detector that flags likely secrets in prompts.
5. Dashboard pages
	•	Overview: cost by agent, tool, run; budget burn.
	•	Waste report: token breakdown by source with top leaks.
	•	Cache lab: prompt-cache hit rate and layout suggestions; semantic cache threshold slider with the tradeoff chart.
	•	Loop incidents: stopped runs with the repeated pattern shown.
	•	RAG quality: recall, precision, faithfulness, unused chunks.
	•	Guardrails: configure caps, limits, allowlists, approvals.
	•	Inference lab (static): results and decision guide from the GPU benchmarks.
6. Inference Tradeoff Lab (offline)
Benchmark on vLLM with a small open model:
	•	Configurations: baseline, quantized weights (for example AWQ, GPTQ, FP8), quantized KV cache, prefix caching, speculative decoding, and combinations.
	•	Metrics: time to first token, per-token latency, throughput, GPU memory, and quality on a fixed eval set.
	•	Test at low and high concurrency.
	•	Hypothesis to test, not assume: speculative decoding helps latency most under light load and its benefit shrinks as batch sizes grow; quantization mainly saves memory and can improve throughput with some quality risk.
	•	Output: a decision guide (for example: low-traffic chat, high-throughput batch, long context).
All numbers in the write-up must come from actual runs.
7. Demo strategy
A public demo on my own API key could burn money quickly. So:
	•	Default: replay mode using recorded agent traces (zero cost).
	•	Optional live mode: bring-your-own-key, never stored, with a hard spend cap.
	•	Include a recorded run of a looping agent being caught by the circuit breaker. It is the most memorable demo.
	•	Use my own agents (for example the multi-agent orchestrator or the incident engine) as the real workloads for the traces.
8. Build plan
Week
Goal
1
Streaming proxy, cost logging, Postgres schema, overview page
2
Waste report and loop detection
3
Budgets and guardrails, prompt-cache analyzer
4
Semantic cache and the tradeoff chart
5
RAG eval view, inference lab run and write-up
9. Success criteria (what makes this a 10/10 project)
	•	A live demo link and a 60-second video at the top of the README.
	•	At least one benchmark table with real, reproducible numbers (waste reduced, loops caught, semantic cache false-hit rate, inference tradeoffs).
	•	A clear one-line statement of who it is for.
	•	3 to 5 real users (friends, open-source developers) and their feedback.
	•	A blog or LinkedIn write-up of what I learned.
	•	Tests (Pytest for the Python parts, plus TypeScript tests for the proxy logic) and CI via GitHub Actions.
10. Decisions already made vs. still open
Decided:
	•	Project is TokenLens plus the Inference Tradeoff Lab.
	•	Deploy dashboard and proxy on Vercel; heavy evals offline.
	•	Bring-your-own-key, privacy-by-default logging.
	•	Replay-mode demo by default.
Still open (please help me decide):
	•	Exact Next.js and database setup (ORM choice: Drizzle or Prisma).
	•	Whether to write the proxy in TypeScript on Vercel, or keep a small Python/FastAPI service elsewhere for the logic and use Vercel only for the dashboard.
	•	Which small open model and which GPU option to use for the inference lab.
	•	Which provider(s) to support first (OpenAI-compatible first is the suggested default).
	•	Whether to grow this into a startup or keep it as a portfolio project.
11. How I want you (Claude) to work with me
	•	Be honest and direct. If an idea is crowded or weak, say so.
	•	Do not invent benchmark numbers, pricing, or provider limits. If something may have changed (Vercel limits, provider cache rules, model pricing), tell me to verify or search current docs.
	•	Prefer small, working, testable steps over big designs.
	•	Match my philosophy: verifiable and human-gated. Deterministic checks over LLM judgment wherever possible.
	•	Explain tradeoffs briefly, then give a recommendation.
	•	When writing code, include tests, and keep files organized.
12. First tasks for this session
	•	Propose the repository structure (monorepo layout for the Next.js app, the Python eval scripts, and docs).
	•	Write the Postgres schema (runs, requests, token segments, tool calls, incidents, budgets).
	•	Implement the streaming proxy route with token counting and cost logging.
	•	Implement loop detection as a pure, unit-tested module.
Start with task 1 and ask me at most one clarifying question if something blocks you.
