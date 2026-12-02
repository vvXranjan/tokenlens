"""Run a real open-source agent (smolagents ToolCallingAgent) through TokenLens.

Every task runs in two modes with the same model and prompt:
  monitor  TokenLens records loops but lets every call through, so the
           agent stops only at its own step limit (the usual setup).
  enforce  TokenLens returns 422 on a detected loop and the run ends.

The same task in both modes gives the A/B; the monitor runs also give a
counterfactual (what enforcing would have cut from that very run).

  export GROQ_API_KEY=...   (read -s GROQ_API_KEY && export GROQ_API_KEY)
  python run_bench.py --base-url http://localhost:3000/api/v1 --tag b1

Writes out/<tag>.jsonl: one line per run with the graded outcome. Tokens
and cost come from TokenLens' own trace (npm run bench:report).
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
from pathlib import Path

from smolagents import OpenAIServerModel, ToolCallingAgent, tool

import workload

AGENT_NAME = "smolagents-support"
# The provider refused the model's own output: malformed or invented tool calls,
# unparseable generations (Groq returns 400 with code tool_use_failed and similar).
PROVIDER_REJECTED = re.compile(
    r"tool_use_failed|Failed to parse tool call|Failed to call a function|Tool choice is (required|none)"
    r"|Tool call validation failed|Parsing failed\. The model generated output|failed_generation"
)


def build_agent(base_url: str, api_key: str, model: str, run_id: str, mode: str, max_steps: int, tool_choice: str) -> ToolCallingAgent:
    llm = OpenAIServerModel(
        model_id=model,
        # smolagents asks for tool_choice="required" by default. Groq's handling of
        # "required" for gpt-oss models is unreliable (400 tool_use_failed), so the
        # benchmark defaults to "auto"; smolagents still parses text answers.
        tool_choice=tool_choice,
        api_base=base_url,
        api_key=api_key,
        client_kwargs={
            "max_retries": 8,  # rides out provider rate limits (429 + retry-after)
            "default_headers": {
                "x-run-id": run_id,
                "x-agent-name": AGENT_NAME,
                "x-tokenlens-loop-guard": mode,
            },
        },
    )
    return ToolCallingAgent(tools=[tool(f) for f in workload.TOOLS], model=llm, max_steps=max_steps, verbosity_level=0)


def run_one(args, task: workload.Task, mode: str, rep: int) -> dict:
    run_id = f"bench-{args.tag}-{task.id}-{mode}-{rep}"
    agent = build_agent(args.base_url, args.api_key, args.model, run_id, mode, args.max_steps, args.tool_choice)
    started = time.time()
    out = {"run_id": run_id, "task": task.id, "kind": task.kind, "mode": mode, "rep": rep, "model": args.model, "tool_choice": args.tool_choice}
    try:
        result = agent.run(task.prompt, return_full_result=True)
        answer = str(result.output)
        out.update(
            ended="max_steps" if result.state == "max_steps_error" else "answered",
            answer=answer[:500],
            success=result.state == "success" and task.check(answer),
            agent_steps=len([s for s in result.steps if s.get("step_number") is not None]),
        )
    except Exception as e:  # noqa: BLE001 - a benchmark must record every way a run ends
        text = f"{type(e).__name__}: {e}"
        if re.search(r"loop_detected|TokenLens stopped this run", text):
            ended = "stopped_by_tokenlens"
        elif PROVIDER_REJECTED.search(text):
            # The provider rejected the model's own tool call (a known Groq + gpt-oss
            # issue). A real agent failure: recorded, not retried.
            ended = "provider_rejected"
        else:
            ended = "error"  # infrastructure (TokenLens down, network): retried on the next run
        out.update(ended=ended, answer=None, success=False, error=None if ended == "stopped_by_tokenlens" else text[:300])
    out["seconds"] = round(time.time() - started, 1)
    return out


def regrade(path: Path) -> int:
    """Applies the current task checks to stored answers. Prints every change."""
    checks = {t.id: t.check for t in workload.TASKS}
    rows = [json.loads(line) for line in path.read_text().splitlines() if line.strip()]
    changed = 0
    for r in rows:
        if r["ended"] != "answered" or r.get("answer") is None:
            continue
        now = bool(checks[r["task"]](r["answer"]))
        if now != r["success"]:
            print(f"{r['run_id']}: {r['success']} -> {now}")
            r["success"] = now
            changed += 1
    path.write_text("".join(json.dumps(r) + "\n" for r in rows))
    print(f"Re-graded {len(rows)} runs, {changed} changed.")
    return 0


def main(argv=None) -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--base-url", default="http://localhost:3000/api/v1", help="TokenLens URL (not the provider)")
    p.add_argument("--model", default="openai/gpt-oss-20b")
    p.add_argument("--tag", required=True, help="name for this batch, e.g. b1")
    p.add_argument("--repeats", type=int, default=3)
    p.add_argument("--modes", default="monitor,enforce")
    p.add_argument("--max-steps", type=int, default=20, help="the agent's own step limit (smolagents default: 20)")
    p.add_argument("--tasks", default="", help="comma-separated task ids (default: all)")
    p.add_argument("--regrade", action="store_true", help="re-grade stored answers with the current checks, then exit (no API calls)")
    p.add_argument("--tool-choice", default="auto", choices=["auto", "required"], help="sent to the provider (smolagents' own default is required)")
    args = p.parse_args(argv)
    if not re.fullmatch(r"[a-z0-9-]+", args.tag):
        p.error("--tag: lowercase letters, digits and dashes only")
    if args.regrade:
        return regrade(Path(__file__).parent / "out" / f"{args.tag}.jsonl")
    args.api_key = os.environ.get("GROQ_API_KEY") or os.environ.get("OPENAI_API_KEY")
    if not args.api_key:
        p.error("set GROQ_API_KEY (or OPENAI_API_KEY) in the environment")

    tasks = [t for t in workload.TASKS if not args.tasks or t.id in args.tasks.split(",")]
    modes = [m for m in args.modes.split(",") if m in ("monitor", "enforce")]
    path = Path(__file__).parent / "out" / f"{args.tag}.jsonl"
    path.parent.mkdir(exist_ok=True)
    done = set()
    if path.exists():
        # Resumable: skip runs already recorded, but retry ones that failed for
        # infrastructure reasons (TokenLens down, network). Drop those lines so
        # the report only sees each run once.
        rows = [json.loads(line) for line in path.read_text().splitlines() if line.strip()]
        for r in rows:
            if r["ended"] == "error" and PROVIDER_REJECTED.search(r.get("error") or ""):
                r["ended"] = "provider_rejected"
        kept = [r for r in rows if r["ended"] != "error"]
        if len(kept) != len(rows) or any(r["ended"] == "provider_rejected" for r in kept):
            path.write_text("".join(json.dumps(r) + "\n" for r in kept))
            if len(rows) != len(kept):
                print(f"Retrying {len(rows) - len(kept)} run(s) that ended in an error.")
        done = {r["run_id"] for r in kept}

    total = len(tasks) * len(modes) * args.repeats
    n = 0
    with path.open("a") as f:
        for rep in range(1, args.repeats + 1):
            for task in tasks:
                for mode in modes:
                    n += 1
                    if f"bench-{args.tag}-{task.id}-{mode}-{rep}" in done:
                        continue
                    r = run_one(args, task, mode, rep)
                    f.write(json.dumps(r) + "\n")
                    f.flush()
                    mark = "ok " if r["success"] else "-- "
                    print(f"[{n}/{total}] {mark}{task.id:<16} {mode:<8} {r['ended']:<22} {r['seconds']}s", flush=True)
                    if r["ended"] == "error":
                        print(f"      {r['error']}", file=sys.stderr)
    print(f"\nWrote {path}. Next: npm run bench:report -w apps/web -- --tag {args.tag}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
