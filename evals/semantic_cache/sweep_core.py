"""Pure logic for the semantic-cache threshold sweep. No model calls here,
so it is unit-tested; sweep.py does the embedding and I/O.

Each labeled pair is (cached query A, new query B). At threshold t the
cache serves B from A's answer when cosine(A, B) >= t.

- equivalent pairs: serving is correct and saves B's whole call.
- non-equivalent pairs: serving returns a confident wrong answer.

Rates are reported per class so they do not depend on the 50/50 mix of
the dataset. Non-equivalent pairs are deliberate near-misses, so their
false-hit rate is a worst case, not an estimate of real traffic.
"""
from __future__ import annotations

import math
from collections import defaultdict
from typing import Iterable, Sequence

import numpy as np


def cosine_rows(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    """Row-wise cosine similarity of two (n, d) arrays."""
    a = np.asarray(a, dtype=np.float64)
    b = np.asarray(b, dtype=np.float64)
    na = np.linalg.norm(a, axis=1)
    nb = np.linalg.norm(b, axis=1)
    if np.any(na == 0) or np.any(nb == 0):
        raise ValueError("zero-length embedding")
    return np.sum(a * b, axis=1) / (na * nb)


def wilson(k: int, n: int, z: float = 1.96) -> tuple[float, float]:
    """95% Wilson score interval for k successes out of n."""
    if n == 0:
        return (0.0, 1.0)
    p = k / n
    denom = 1 + z * z / n
    centre = (p + z * z / (2 * n)) / denom
    half = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / denom
    return (max(0.0, centre - half), min(1.0, centre + half))


def sweep(
    similarities: Sequence[float],
    equivalent: Sequence[bool],
    thresholds: Iterable[float],
) -> list[dict]:
    sims = np.asarray(similarities, dtype=np.float64)
    eq = np.asarray(equivalent, dtype=bool)
    if sims.shape != eq.shape:
        raise ValueError("similarities and labels differ in length")
    positives = int(eq.sum())
    negatives = int((~eq).sum())
    rows = []
    for t in thresholds:
        served = sims >= t
        tp = int((served & eq).sum())
        fp = int((served & ~eq).sum())
        lo, hi = wilson(fp, negatives)
        rows.append(
            {
                "threshold": round(float(t), 4),
                "truePositives": tp,
                "falsePositives": fp,
                "positives": positives,
                "negatives": negatives,
                # Share of true repeats answered from cache = calls saved.
                "repeatHitRate": tp / positives if positives else 0.0,
                # Share of near-miss queries given a wrong cached answer.
                "nearMissFalseHitRate": fp / negatives if negatives else 0.0,
                "nearMissFalseHitRate95": [lo, hi],
                # Of everything served from cache, the share that was wrong.
                "wrongShareOfServed": fp / (tp + fp) if tp + fp else 0.0,
            }
        )
    return rows


def recommend(rows: list[dict], max_false_hit_rate: float) -> dict | None:
    """Lowest threshold whose near-miss false-hit rate stays within the
    limit, judged by the upper end of its 95% interval so a small dataset
    cannot make a risky threshold look safe. None if no threshold qualifies."""
    ok = [r for r in rows if r["nearMissFalseHitRate95"][1] <= max_false_hit_rate]
    if not ok:
        return None
    return min(ok, key=lambda r: r["threshold"])


def false_hits_by_category(
    similarities: Sequence[float],
    equivalent: Sequence[bool],
    categories: Sequence[str],
    threshold: float,
) -> dict[str, dict[str, int]]:
    out: dict[str, dict[str, int]] = defaultdict(lambda: {"pairs": 0, "falseHits": 0})
    for s, e, c in zip(similarities, equivalent, categories):
        if e:
            continue
        out[c]["pairs"] += 1
        if s >= threshold:
            out[c]["falseHits"] += 1
    return dict(sorted(out.items()))


def threshold_grid(start: float = 0.50, stop: float = 0.99, step: float = 0.01) -> list[float]:
    n = int(round((stop - start) / step)) + 1
    return [round(start + i * step, 4) for i in range(n)]
