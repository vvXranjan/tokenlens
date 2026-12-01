"""Pure helpers for the inference lab: workloads, quality tasks with known
answers, and metric summaries. No GPU or network here, so it is tested."""
from __future__ import annotations

import math
import random
import re
from dataclasses import dataclass


def percentile(values: list[float], p: float) -> float | None:
    """Linear-interpolated percentile (p in 0..100); None for no data."""
    if not values:
        return None
    s = sorted(values)
    if len(s) == 1:
        return s[0]
    k = (len(s) - 1) * p / 100
    lo, hi = math.floor(k), math.ceil(k)
    return s[lo] + (s[hi] - s[lo]) * (k - lo)


@dataclass
class RequestRecord:
    ok: bool
    start: float
    first_token: float | None
    end: float
    output_tokens: int


def summarize(records: list[RequestRecord], wall_seconds: float) -> dict:
    """TTFT, inter-token latency, throughput and error rate for one load level."""
    ok = [r for r in records if r.ok and r.first_token is not None]
    ttft = [(r.first_token - r.start) * 1000 for r in ok]
    itl = [
        (r.end - r.first_token) * 1000 / (r.output_tokens - 1)
        for r in ok
        if r.output_tokens > 1 and r.end > r.first_token
    ]
    tokens = sum(r.output_tokens for r in ok)
    return {
        "requests": len(records),
        "errors": len(records) - len(ok),
        "ttftMsP50": percentile(ttft, 50),
        "ttftMsP95": percentile(ttft, 95),
        "itlMsP50": percentile(itl, 50),
        "itlMsP95": percentile(itl, 95),
        "outputTokensPerSec": tokens / wall_seconds if wall_seconds > 0 else None,
        "requestsPerSec": len(ok) / wall_seconds if wall_seconds > 0 else None,
    }


SHARED_PREFIX = (
    "You are a support assistant for an online store. Follow the policy below exactly.\n"
    + "\n".join(f"Policy {i}: Orders over {i * 10} dollars ship free; returns accepted within {i + 14} days." for i in range(1, 60))
)


def workload(n: int, seed: int = 0, shared_prefix: bool = True) -> list[str]:
    """Deterministic prompts. With shared_prefix every prompt starts with the
    same long policy text, which is what prefix caching can reuse."""
    rng = random.Random(seed)
    topics = ["a late order", "a damaged item", "a refund", "a wrong size", "a missing invoice", "a cancelled order"]
    prompts = []
    for i in range(n):
        q = f"Customer {i}: I have {rng.choice(topics)} for order {rng.randint(1000, 9999)}. Write a short, polite reply."
        prompts.append(f"{SHARED_PREFIX}\n\n{q}" if shared_prefix else q)
    return prompts


def quality_tasks(n: int = 60, seed: int = 7) -> list[dict]:
    """Tasks whose correct answer is computed, not hand-labeled."""
    rng = random.Random(seed)
    words = ["lantern", "harbor", "copper", "meadow", "quartz", "violet", "ember", "falcon", "glacier", "orchid"]
    tasks = []
    for i in range(n):
        kind = i % 3
        if kind == 0:
            a, b = rng.randint(12, 99), rng.randint(12, 99)
            tasks.append({"prompt": f"What is {a} * {b}? Reply with the number only.", "answer": str(a * b)})
        elif kind == 1:
            w = rng.choice(words)
            tasks.append({"prompt": f"Spell the word '{w}' backwards. Reply with the reversed word only.", "answer": w[::-1]})
        else:
            nums = [rng.randint(1, 50) for _ in range(5)]
            tasks.append({"prompt": f"What is the largest number in this list: {nums}? Reply with the number only.", "answer": str(max(nums))})
    return tasks


def normalize_answer(text: str) -> str:
    t = text.strip().lower()
    t = re.sub(r"^(the answer is|answer:)\s*", "", t)
    return re.sub(r"[\s.,!\"'`*]+", "", t)


def score_quality(tasks: list[dict], outputs: list[str]) -> dict:
    correct = sum(normalize_answer(o) == normalize_answer(t["answer"]) for t, o in zip(tasks, outputs))
    return {"tasks": len(tasks), "correct": correct, "accuracy": correct / len(tasks) if tasks else None}


_KV_PATTERNS = [
    re.compile(r"KV cache size:\s*([\d,]+)\s*tokens", re.I),
    re.compile(r"Maximum concurrency for [\d,]+ tokens per request:\s*([\d.]+)x", re.I),
]


def kv_cache_tokens_from_log(log_text: str) -> int | None:
    """KV-cache capacity in tokens from vLLM's startup log, if it reports it.
    Log formats change between vLLM versions; returns None if not found."""
    m = _KV_PATTERNS[0].findall(log_text)
    return int(m[-1].replace(",", "")) if m else None
