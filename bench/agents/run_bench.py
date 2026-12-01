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


def build_agent(base_url: str, api_key: str, model: str, run_id: str, mode: str, max_steps: int) -> ToolCallingAgent:
    llm = OpenAIServerModel(
        model_id=model,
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
    agent = build_agent(args.base_url, args.api_key, args.model, run_id, mode, args.max_steps)
    started = time.time()
    out = {"run_id": run_id, "task": task.id, "kind": task.kind, "mode": mode, "rep": rep, "model": args.model}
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
        stopped = bool(re.search(r"loop_detected|TokenLens stopped this run", text))
        out.update(ended="stopped_by_tokenlens" if stopped else "error", answer=None, success=False, error=None if stopped else text[:300])
    out["seconds"] = round(time.time() - started, 1)
    return out


def main(argv=None) -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--base-url", default="http://localhost:3000/api/v1", help="TokenLens URL (not the provider)")
    p.add_argument("--model", default="openai/gpt-oss-20b")
    p.add_argument("--tag", required=True, help="name for this batch, e.g. b1")
    p.add_argument("--repeats", type=int, default=3)
    p.add_argument("--modes", default="monitor,enforce")
    p.add_argument("--max-steps", type=int, default=20, help="the agent's own step limit (smolagents default: 20)")
    p.add_argument("--tasks", default="", help="comma-separated task ids (default: all)")
    args = p.parse_args(argv)
    if not re.fullmatch(r"[a-z0-9-]+", args.tag):
        p.error("--tag: lowercase letters, digits and dashes only")
    args.api_key = os.environ.get("GROQ_API_KEY") or os.environ.get("OPENAI_API_KEY")
    if not args.api_key:
        p.error("set GROQ_API_KEY (or OPENAI_API_KEY) in the environment")

    tasks = [t for t in workload.TASKS if not args.tasks or t.id in args.tasks.split(",")]
    modes = [m for m in args.modes.split(",") if m in ("monitor", "enforce")]
    path = Path(__file__).parent / "out" / f"{args.tag}.jsonl"
    path.parent.mkdir(exist_ok=True)
    done = set()
    if path.exists():  # resumable: skip runs already recorded
        done = {json.loads(line)["run_id"] for line in path.read_text().splitlines() if line.strip()}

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
