# Agent benchmark

A real open-source agent, smolagents' `ToolCallingAgent`, runs support tasks
for a fictional shop through TokenLens. It answers two questions with
numbers from TokenLens' own traces:

1. **Where do an agent's tokens go?** Input split into the system prompt,
   tool definitions, history, tool output and failed-tool retries; output
   split into answer and reasoning.
2. **Does the loop guard pay off, and at what risk?** Each task runs twice
   with the same model: loop guard `monitor` (records, never blocks; the
   agent stops at its own 20-step limit) and `enforce` (stops the run).
   The monitor runs also show exactly what enforcing would have cut from
   each run, compared with a plain step cap on the same runs.

## Workload (`workload.py`)

12 tasks over deterministic local tools (no network): 8 normal tasks and
4 where a tool fails like a real service (billing API times out; order ID
does not exist). The right answer to those is "I can't, because...". Every
answer is graded by a check; the expected numbers are derived from the
fixture data and unit-tested (`test_workload.py`).

Grading change, recorded honestly: after batch `b2` the "order not found"
check was widened to accept "cannot be found" and "couldn't locate", because
two correct answers had been graded as failures. Re-grade a batch with the
current checks (no API calls) using `python bench/agents/run_bench.py
--tag b2 --regrade`; it prints every change.

This is a small, hand-built workload. It shows how one popular framework
behaves on one model; it is not a general agent benchmark.

## Run it

On your Mac, with TokenLens running locally (`npm run dev` in `apps/web`)
or deployed:

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install "smolagents[openai]==1.26.0"
read -s GROQ_API_KEY && export GROQ_API_KEY      # paste, Enter (stays out of history)
python bench/agents/run_bench.py --tag b1 --base-url http://localhost:3000/api/v1
npm run bench:report -w apps/web -- --tag b1
```

- Default: 12 tasks × 2 modes × 3 repeats = 72 runs on `openai/gpt-oss-20b`.
  At Groq's listed prices this costs cents. On Groq's free tier it may hit
  rate limits; the runner retries, and it is resumable: run the same
  command again to continue.
- `--repeats 1` for a quick pass, `--tasks invoice-total,order-total` for
  a subset, `--model openai/gpt-oss-120b` to compare models.
- Raw outcomes go to `bench/agents/out/<tag>.jsonl` (git-ignored). The
  report writes `results/agent-bench-<tag>.json` and `.md`, and
  `results/agent-bench.json`, which the dashboard's Agent bench page and
  `/about` show. Commit those.

## What smolagents does that matters here

smolagents does not send tool calls in the API's `tool_calls` field. It
writes them into the conversation as text (`Calling tools:\n[{'id': ...}]`)
and sends results as user messages (`Observation:\n...`). TokenLens parses
this format (`packages/core/src/frameworks.ts`), so its loop guard sees
real tool calls and tool errors are counted as retries. Without that, a
stuck smolagents run looks like plain chat.
