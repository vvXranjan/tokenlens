# Launch kit (drafts)

Drafts for the parts of "done" that are not code. Every number here comes
from `docs/FINDINGS.md` and `results/`. Re-check them if you add runs.

## 1. 60-second video script

Numbers from `docs/FINDINGS.md` (48 smolagents runs, Groq gpt-oss-20b).

| Time | Screen | Say |
|---|---|---|
| 0–8 s | Demo overview | "AI agents burn tokens and the bill only shows the total. TokenLens is a proxy: change one base URL and every call is traced." |
| 8–20 s | A smolagents run's token split | "I ran a real open-source agent, smolagents, 48 times. 95% of its input was the same system prompt and tool definitions, re-sent on every step. 80% of its output was reasoning." |
| 20–32 s | Agent bench page | "27% of runs didn't fail because of the agent. The provider rejected the model's own tool calls. TokenLens records each one." |
| 32–46 s | Agent bench, watch vs enforce | "I expected my loop guard to save money. No run looped, and blocking stopped agents that were retrying a broken tool just before they answered correctly. So I fixed a double-count bug it exposed and made it watch-only by default." |
| 46–56 s | Cache lab chart | "Same lesson with semantic caching: look-alike questions scored as high as true repeats, so it stays off." |
| 56–60 s | About page | "Open source, read-only demo, link below." |

## 2. Write-up draft (LinkedIn / blog)

**Title:** I measured my own agent guardrail, and it made things worse

I built TokenLens, a proxy that sits between an agent and the model API and
explains where the tokens go. Then I ran a real open-source agent,
smolagents, through it: 48 graded support tasks on openai/gpt-oss-20b on
Groq, four of them with a tool that fails like a real service.

What I found:

- **The waste is resent context.** About 95% of input tokens were the same
  system prompt and tool definitions, sent again on every step. smolagents
  even puts tool descriptions in its system prompt and in the tools field,
  so they are paid for twice. This is what prompt caching is for.
- **Reasoning is most of the output.** About 80% of output tokens.
- **The provider failed more often than the agent.** 13 of 48 runs ended
  because Groq rejected the model's own tool call (malformed arguments, a
  tool called `json` that does not exist).
- **My loop guard was wrong.** No run looped. On a broken tool the agent
  retried 3 to 5 times, then told the user the service was down. Blocking
  killed those runs just before the right answer. The data also exposed a
  bug: one tool repeated was counted twice, as a repeat and as a "cycle",
  so the stricter limit won. Fixed, and the guard now watches by default.
- **Semantic caching was unsafe in my test.** On 100 hand-labelled pairs,
  look-alike questions ("100 USD to EUR" vs "100 EUR to USD", 0.99+
  similarity) scored as high as true repeats. Two embedding models, no
  safe threshold.

What I'd do differently: test the feature against real agent behaviour
before deciding its default. A fixed retry limit cannot tell "retrying,
about to give up" from "stuck".

Limits: 48 runs, one model, one framework, one small workload.

Code: https://github.com/vvXranjan/tokenlens · Demo: https://tokenlens-demo.vercel.app/about

## 3. First users (3–5)

Who to ask: people who run agents daily (classmates, ex-colleagues,
open-source agent builders).

Ask them to: point one agent at a TokenLens instance for a day (their own
key, a small budget set), then answer:

1. What did the waste report show you that you didn't know?
2. Did any guardrail or loop warning fire? Was it right?
3. What was confusing or missing?
4. Would you keep it running? Why or why not?

Record answers in `docs/feedback/<name>.md` (with permission to quote).
