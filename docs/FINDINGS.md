# What TokenLens found on a real agent

Two batches, 48 runs, December 2026. Raw reports:
[`results/agent-bench-b2.md`](../results/agent-bench-b2.md),
[`results/agent-bench-b3.md`](../results/agent-bench-b3.md).
How to reproduce: [`bench/agents/README.md`](../bench/agents/README.md).

## Setup

- **Agent:** smolagents 1.26 `ToolCallingAgent` (Hugging Face's open-source
  agent library), unchanged except `tool_choice="auto"` (see below).
- **Model:** `openai/gpt-oss-20b` on Groq, free tier, through TokenLens.
- **Work:** 12 support tasks over deterministic local tools. 8 normal, 4
  where a tool fails like a real service (billing API times out; order ID
  does not exist). Every answer is graded by a check.
- **Design:** each task runs twice, loop guard watching (`monitor`) and
  blocking (`enforce`). b2 ran first; b3 ran after the loop-guard fix
  below, so b3 is the check on that fix.
- **Cost:** $0.036 for all 48 runs at Groq's listed prices.

## Findings

| | b2 | b3 |
|---|---:|---:|
| Input tokens that were the system prompt + tool definitions, resent every call | 94.0% | 95.5% |
| Output tokens that were hidden reasoning | 80.8% | 80.1% |
| Runs that crashed because Groq rejected the model's own tool call | 8 / 24 | 5 / 24 |
| Runs that looped until the step limit | 0 / 24 | 0 / 24 |
| Runs blocked by the loop guard whose watched twin succeeded | 1 | 2 |
| Rate-limit (429) retries by the client | 227 | 1,025 |

**1. The waste is resent context, not the answer.** About 95% of every
call's input was the same 4,500-character smolagents system prompt and the
same tool definitions, sent again on every step. (smolagents also puts the
tool descriptions in its system prompt, so they are paid for twice.) The
conversation itself, tool results and errors were about 5%. This is what
provider prompt caching is for; Groq bills cached input at half price.

**2. Most output is reasoning nobody reads.** About 80% of output tokens
were reasoning tokens.

**3. The provider failed more often than the agent.** 13 of 48 runs (27%)
ended because Groq returned 400 for the model's own output: malformed tool
arguments, a call to a tool named `json` that does not exist, or output it
could not parse. Groq's handling of `tool_choice="required"` for gpt-oss
was worse (2 of 2 failed in a probe), which is why the benchmark uses
`auto`. These are known issues on Groq's forum.

**4. No run looped, and blocking hurt.** On the broken-tool tasks the model
retried the failing tool 3 to 5 times, then told the user the service was
down: a correct answer. Watched, those tasks succeeded 75% (b2) and 100%
(b3) of the time; blocked, 50% and 25%. The guard stopped agents just
before they gave the right answer.

## What changed because of it

- **Bug fixed:** one tool repeated was counted both as a repeated call
  (limit 4) and as a "cycle" (limit 3), so the stricter limit won and a
  third retry tripped the guard. Cycles now need two different steps.
- **Default changed:** the loop guard now watches by default and blocks
  only with `LOOP_GUARD=enforce` or a per-request header. In b3, after the
  fix, it fired at exactly 4 identical calls, as designed, and still
  stopped two runs that would have succeeded. A fixed limit cannot tell
  "retrying, about to give up" from "stuck"; blocking needs a better signal
  or a nudge before the block.
- **TokenLens learned smolagents' format.** smolagents writes tool calls
  into the chat as text, not the API's tool-call fields. TokenLens now
  parses that, so it sees the real tool calls and counts tool errors as
  retries.

## Limits (read before quoting)

- 48 runs, one model, one framework, one small hand-made workload. The
  percentages are this setup's, not a general rate.
- Token splits per segment are estimates (about 4 characters per token)
  scaled to the provider's real totals.
- The "not found" grader was widened after b2 (two correct answers had
  failed); both batches are graded with the current checks, and the change
  is listed in `bench/agents/README.md`.
- Free-tier rate limits made runs slow; 429 retries are excluded from call
  counts and were not billed.
- b3 used a second Groq account to finish the last two runs after the
  first hit its daily token limit.
- The loop guard's benefit on an agent that really loops is not shown
  here; this model did not loop on this workload.
