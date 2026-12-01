# Launch kit (drafts)

Drafts for the parts of "done" that are not code. Every `[[…]]` must be
replaced with a number from a real run (results/*.json or the dashboard)
before anything is published. Do not publish with placeholders.

## 1. 60-second video script

| Time | Screen | Say |
|---|---|---|
| 0–8 s | Overview page | "My agents were burning tokens and I couldn't see where. TokenLens is a proxy: change one base URL and every call is logged." |
| 8–20 s | A run's waste report | "This run spent [[x]]% of its input tokens re-sending the same tool schemas on every step. That's the biggest leak, and here's the fix." |
| 20–32 s | Incidents page, the looping run | "This agent kept retrying a failing deploy. After the third identical call TokenLens stopped it before the next request reached the provider." |
| 32–44 s | Guardrails + Approvals | "Budgets, step limits and tool deny lists per agent. Above a spend threshold, a human has to approve before the run continues." |
| 44–56 s | Cache lab chart | "Semantic caching can return confidently wrong answers. I measured it: at 0.95, it served 11 of 50 true repeats but answered 15 of 50 look-alike questions wrongly. So TokenLens keeps it off." |
| 56–60 s | README | "Open source, link below." |

Record with real runs (one of your own agents through the proxy), not only the demo seed.

## 2. Write-up draft (LinkedIn / blog)

**Title:** What my AI agents were actually spending tokens on

I built TokenLens, a proxy that sits between an agent and the model API and
explains where the tokens go. I pointed [[agent name]] at it for
[[n]] runs.

What I found:

- **Reasoning tokens hide in plain sight.** A 5-word answer from
  gpt-oss-20b on Groq used 186 output tokens, 170 of them reasoning
  (one call; measure across real runs before generalizing).
- **Tool schemas are the silent cost.** [[x]]% of input tokens were tool
  definitions re-sent on every step.
- **Loops are cheap to catch.** Deterministic checks (same call + same
  result three times) stopped [[n]] runs; no LLM judge needed.
- **Prompt caching was breaking** because of [[cause, e.g. a timestamp in
  the system prompt]]; fixing it took the cache hit rate from [[a]]% to [[b]]%.
- **Semantic caching was unsafe in my test.** With all-MiniLM-L6-v2 on 100
  hand-labeled pairs, no similarity threshold was safe: at 0.95 the cache
  served 11 of 50 true repeats but gave wrong answers to 15 of 50
  look-alike questions. "Convert 100 USD to EUR" vs "100 EUR to USD"
  scored 0.99+ similarity. A second model (bge-small-en-v1.5) did no
  better: at its best threshold, 44% of cache answers were still wrong.
  (Small hand-labeled dataset; two embedding models.)
- **Inference settings:** on a [[GPU]] with [[model]], [[decision guide
  result]].

What I'd do differently: [[honest lesson]].

Code: [[GitHub link]] · Demo: [[demo link]]

## 3. First users (3–5)

Who to ask: people who run agents daily (classmates, ex-colleagues,
open-source agent builders).

Ask them to: point one agent at a TokenLens instance for a day (their own
key, a small budget set), then answer:

1. What did the waste report show you that you didn't know?
2. Did any guardrail or loop stop fire? Was it right?
3. What was confusing or missing?
4. Would you keep it running? Why or why not?

Record answers in `docs/feedback/<name>.md` (with permission to quote).
