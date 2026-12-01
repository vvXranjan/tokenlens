"""Inference Tradeoff Lab: run each vLLM configuration, load it at several
concurrency levels, check quality, and write results/inference-lab.json.

Needs a CUDA GPU and vLLM. Every number in the output comes from this run.

    python inference-lab/run_matrix.py \
        --model Qwen/Qwen2.5-1.5B-Instruct \
        --awq-model Qwen/Qwen2.5-1.5B-Instruct-AWQ \
        --concurrency 1 8 32 --requests 64

Check that the model ids exist and fit your GPU before running.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import platform
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parent))
from bench_core import (  # noqa: E402
    RequestRecord,
    kv_cache_tokens_from_log,
    quality_tasks,
    score_quality,
    summarize,
    workload,
)

HERE = Path(__file__).resolve().parent
REPO = HERE.parent


async def stream_one(client: httpx.AsyncClient, base: str, model: str, prompt: str, max_tokens: int) -> RequestRecord:
    start = time.perf_counter()
    first: float | None = None
    tokens = 0
    try:
        async with client.stream(
            "POST",
            f"{base}/chat/completions",
            json={
                "model": model,
                "messages": [{"role": "user", "content": prompt}],
                "max_tokens": max_tokens,
                "temperature": 0,
                "stream": True,
                "stream_options": {"include_usage": True},
            },
        ) as res:
            if res.status_code != 200:
                await res.aread()
                return RequestRecord(False, start, None, time.perf_counter(), 0)
            async for line in res.aiter_lines():
                if not line.startswith("data:"):
                    continue
                data = line[5:].strip()
                if data == "[DONE]":
                    break
                chunk = json.loads(data)
                if chunk.get("usage"):
                    tokens = chunk["usage"].get("completion_tokens", tokens)
                for choice in chunk.get("choices") or []:
                    if first is None and (choice.get("delta") or {}).get("content"):
                        first = time.perf_counter()
        return RequestRecord(first is not None, start, first, time.perf_counter(), tokens)
    except (httpx.HTTPError, json.JSONDecodeError):
        return RequestRecord(False, start, first, time.perf_counter(), tokens)


async def run_load(base: str, model: str, prompts: list[str], concurrency: int, max_tokens: int) -> dict:
    sem = asyncio.Semaphore(concurrency)
    async with httpx.AsyncClient(timeout=httpx.Timeout(300.0)) as client:

        async def one(p: str) -> RequestRecord:
            async with sem:
                return await stream_one(client, base, model, p, max_tokens)

        t0 = time.perf_counter()
        records = await asyncio.gather(*(one(p) for p in prompts))
        wall = time.perf_counter() - t0
    return {"concurrency": concurrency, **summarize(list(records), wall)}


async def run_quality(base: str, model: str) -> dict:
    tasks = quality_tasks()
    async with httpx.AsyncClient(timeout=60.0) as client:
        outputs = []
        for t in tasks:
            r = await client.post(
                f"{base}/chat/completions",
                json={"model": model, "messages": [{"role": "user", "content": t["prompt"]}], "max_tokens": 16, "temperature": 0},
            )
            outputs.append(r.json()["choices"][0]["message"]["content"] if r.status_code == 200 else "")
    return score_quality(tasks, outputs)


def gpu_memory_used_mib() -> float | None:
    try:
        out = subprocess.run(
            ["nvidia-smi", "--query-gpu=memory.used", "--format=csv,noheader,nounits"],
            capture_output=True, text=True, check=True, timeout=10,
        ).stdout
        return float(sum(float(x) for x in out.split()))
    except (OSError, subprocess.SubprocessError, ValueError):
        return None


def gpu_name() -> str | None:
    try:
        return subprocess.run(
            ["nvidia-smi", "--query-gpu=name", "--format=csv,noheader"], capture_output=True, text=True, check=True, timeout=10
        ).stdout.strip().splitlines()[0]
    except (OSError, subprocess.SubprocessError, IndexError):
        return None


def wait_healthy(base_root: str, proc: subprocess.Popen, timeout_s: int) -> bool:
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        if proc.poll() is not None:
            return False
        try:
            if httpx.get(f"{base_root}/health", timeout=2).status_code == 200:
                return True
        except httpx.HTTPError:
            pass
        time.sleep(3)
    return False


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--model", required=True)
    p.add_argument("--awq-model", default=None, help="AWQ checkpoint of the same model; AWQ configs are skipped without it")
    p.add_argument("--configs", nargs="*", default=None, help="subset of config names to run")
    p.add_argument("--concurrency", type=int, nargs="+", default=[1, 8, 32])
    p.add_argument("--requests", type=int, default=64)
    p.add_argument("--max-tokens", type=int, default=128)
    p.add_argument("--port", type=int, default=8011)
    p.add_argument("--gpu-memory-utilization", type=float, default=0.85)
    p.add_argument("--out", type=Path, default=REPO / "results" / "inference-lab.json")
    args = p.parse_args()

    spec = json.loads((HERE / "configs.json").read_text())["configs"]
    if args.configs:
        spec = [c for c in spec if c["name"] in args.configs]
    base_root = f"http://127.0.0.1:{args.port}"
    base = f"{base_root}/v1"
    results = []
    for cfg in spec:
        model = cfg["model"].format(model=args.model, awq_model=args.awq_model or "")
        if not model:
            print(f"skip {cfg['name']}: no --awq-model")
            continue
        cmd = ["vllm", "serve", model, "--port", str(args.port), "--gpu-memory-utilization", str(args.gpu_memory_utilization), *cfg["args"]]
        print(f"\n== {cfg['name']}: {' '.join(cmd)}")
        log = open(HERE / f"vllm-{cfg['name']}.log", "w")
        proc = subprocess.Popen(cmd, stdout=log, stderr=subprocess.STDOUT)
        entry = {"name": cfg["name"], "model": model, "args": cfg["args"]}
        try:
            if not wait_healthy(base_root, proc, timeout_s=900):
                entry["error"] = f"server did not start; see inference-lab/vllm-{cfg['name']}.log"
                print(entry["error"])
                results.append(entry)
                continue
            # Warm-up so compile/caching cost is not counted in the first level.
            asyncio.run(run_load(base, model, workload(4, seed=99), 2, 16))
            # nvidia-smi mostly shows vLLM's preallocated pool (set by
            # --gpu-memory-utilization); KV-cache capacity is the useful number.
            entry["gpuMemoryMiB"] = gpu_memory_used_mib()
            log.flush()
            entry["kvCacheTokens"] = kv_cache_tokens_from_log((HERE / f"vllm-{cfg['name']}.log").read_text(errors="ignore"))
            entry["load"] = []
            for c in args.concurrency:
                level = asyncio.run(run_load(base, model, workload(args.requests, seed=c), c, args.max_tokens))
                print(f"  c={c}: {level}")
                entry["load"].append(level)
            entry["quality"] = asyncio.run(run_quality(base, model))
            print(f"  quality: {entry['quality']}")
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=60)
            except subprocess.TimeoutExpired:
                proc.kill()
            log.close()
        results.append(entry)

    try:
        import vllm  # type: ignore

        vllm_version = getattr(vllm, "__version__", None)
    except ImportError:
        vllm_version = None
    out = {
        "schema": 1,
        "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "environment": {"gpu": gpu_name(), "vllm": vllm_version, "python": platform.python_version()},
        "workload": {"requests": args.requests, "maxTokens": args.max_tokens, "sharedPrefix": True, "concurrency": args.concurrency},
        "configs": results,
    }
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(out, indent=2) + "\n")
    print(f"\nWrote {args.out}")


if __name__ == "__main__":
    main()
