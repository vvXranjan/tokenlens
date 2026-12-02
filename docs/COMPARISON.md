# How TokenLens compares

Checked against each project's own docs on 2026-12-01. These products
change quickly; check the links before quoting this.

## Short version

Langfuse and Helicone are mature, broad platforms. Use them for tracing,
evals, prompt management and team dashboards. TokenLens is a narrow,
single-purpose tool: it reads an agent's conversation on every call and
acts on it before the call is billed. It is meant to sit in front of a
provider, not to replace an observability platform.

## Side by side

| | Langfuse | Helicone | OpenRouter Agent SDK | TokenLens |
|---|---|---|---|---|
| How you connect | SDKs / OpenTelemetry, or its AI Gateway (swap base URL; OpenAI and Anthropic) | AI Gateway (swap base URL) | Use their SDK's `callModel` | Proxy (swap base URL); any OpenAI-compatible provider |
| Traces, sessions, agent graphs | Yes, deep | Sessions and traces | No | Runs and steps only |
| Evals, prompt management, datasets | Yes | Yes | No | No |
| Cost tracking | Yes | Yes, by user / custom property | Per call | Yes, per run and per agent |
| Alerts on cost or errors | Yes (after a threshold is crossed) | Yes | No | No (it blocks instead) |
| Spend limits that block calls | Not documented | Rate limits by request count or cost, per user or property | Caps on steps and cost inside the SDK | Per-run and per-agent budgets, step limits, approval gate |
| Stops a looping run mid-run | Not documented | Not documented | Yes, inside the SDK (off by default) | Yes, at the proxy, before the call is sent (opt-in; watch-only by default) |
| Splits each call's input into system prompt, tool definitions, history, tool output, retries | No (shows the full prompt) | No | No | Yes |
| Understands frameworks that encode tool calls as text (smolagents) | Via its own integrations | No | n/a | Yes |
| Secret detection in prompts | Not documented | Prompt-injection and moderation features, not secrets | No | Yes, stores the kind only |
| Self-hostable, open source | Yes | Yes | SDK is open | Yes |
| Maturity | Large team, years in production | Large team, years in production | Shipped 2026 | One-person project |

"Not documented" means we did not find it in their docs, not that it is
impossible to build on top of them.

Sources: [Langfuse docs](https://langfuse.com/docs),
[Langfuse for agents](https://langfuse.com/changelog/2025-11-05-langfuse-for-agents),
[Helicone docs](https://docs.helicone.ai/introduction),
[Helicone header directory](https://docs.helicone.ai/helicone-headers/header-directory),
[OpenRouter doom-loop detection](https://openrouter.ai/docs/agent-sdk/call-model/doom-loop-detection).

## What TokenLens claims, and the evidence

1. **Stopping loops at the proxy works without changing agent code.**
   Whether it beats a fixed step cap is what the benchmark tests. Evidence: `results/agent-bench-*.md`. The same
   smolagents runs are scored under the loop guard and under step caps of
   5, 8, 10 and 15: runaway runs caught, successful runs wrongly killed, and
   tokens saved.
2. **The waste is in resent context, not in the answer.** Evidence: the
   same report's token split for a real framework (system prompt and tool
   definitions resent on every call, reasoning share of output).
3. **Framework quirks hide agent behaviour from generic tools.** smolagents
   writes tool calls into the chat as text. Before TokenLens parsed that
   format, it could only catch a stuck smolagents run by its repeated text;
   now it sees the repeated tool call itself. A tool that only logs the
   payload shows the text and nothing else.

What it does not claim: better tracing, evals or dashboards than Langfuse
or Helicone, or production scale.

## Using them together

TokenLens forwards to whatever `OPENAI_BASE_URL` points at, so in principle
it can sit in front of another gateway (agent → TokenLens → Helicone or
Langfuse gateway → provider). This is untested.
