"""Semantic-cache threshold sweep: cost saved vs wrong answers.

Embeds both sides of every labeled pair, sweeps the similarity threshold,
and writes results/semantic-cache-sweep.json for the dashboard's Cache lab.

    python evals/semantic_cache/sweep.py                       # local model, free
    python evals/semantic_cache/sweep.py --backend openai \
        --model text-embedding-3-small                        # uses OPENAI_API_KEY, costs a little

All numbers in the output come from the run itself. The dataset is small
and hand-written (see README.md): report the counts and intervals with
any rate you quote.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from sweep_core import (  # noqa: E402
    cosine_rows,
    false_hits_by_category,
    recommend,
    sweep,
    threshold_grid,
)

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent


def load_pairs(path: Path) -> list[dict]:
    rows = [json.loads(line) for line in path.read_text().splitlines() if line.strip()]
    for r in rows:
        missing = {"id", "a", "b", "equivalent", "category"} - r.keys()
        if missing:
            raise ValueError(f"{r.get('id', '?')}: missing {missing}")
    return rows


def embed_local(texts: list[str], model: str) -> np.ndarray:
    from sentence_transformers import SentenceTransformer

    return np.asarray(SentenceTransformer(model).encode(texts, batch_size=64, show_progress_bar=False))


def embed_openai(texts: list[str], model: str) -> np.ndarray:
    key = os.environ.get("OPENAI_API_KEY")
    if not key:
        sys.exit("OPENAI_API_KEY is not set")
    base = os.environ.get("OPENAI_BASE_URL", "https://api.openai.com/v1").rstrip("/")
    out: list[list[float]] = []
    for i in range(0, len(texts), 256):
        req = urllib.request.Request(
            f"{base}/embeddings",
            data=json.dumps({"model": model, "input": texts[i : i + 256]}).encode(),
            headers={"authorization": f"Bearer {key}", "content-type": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=60) as res:
            data = json.load(res)["data"]
        out.extend(d["embedding"] for d in sorted(data, key=lambda d: d["index"]))
    return np.asarray(out)


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--pairs", type=Path, default=HERE / "pairs.jsonl")
    p.add_argument("--backend", choices=["local", "openai"], default="local")
    p.add_argument("--model", default=None, help="default: all-MiniLM-L6-v2 (local) or text-embedding-3-small (openai)")
    p.add_argument("--max-false-hit-rate", type=float, default=0.05,
                   help="risk limit for the recommended threshold, judged on the 95%% upper bound")
    p.add_argument("--out", type=Path, default=REPO / "results" / "semantic-cache-sweep.json")
    args = p.parse_args()

    model = args.model or ("sentence-transformers/all-MiniLM-L6-v2" if args.backend == "local" else "text-embedding-3-small")
    pairs = load_pairs(args.pairs)
    texts = [r["a"] for r in pairs] + [r["b"] for r in pairs]
    print(f"Embedding {len(texts)} texts with {args.backend}:{model} ...")
    vectors = embed_local(texts, model) if args.backend == "local" else embed_openai(texts, model)
    n = len(pairs)
    sims = cosine_rows(vectors[:n], vectors[n:]).tolist()
    eq = [bool(r["equivalent"]) for r in pairs]

    rows = sweep(sims, eq, threshold_grid())
    rec = recommend(rows, args.max_false_hit_rate)
    result = {
        "schema": 1,
        "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "embedding": {"backend": args.backend, "model": model},
        "dataset": {
            "file": str(args.pairs.relative_to(REPO)) if args.pairs.is_relative_to(REPO) else str(args.pairs),
            "sha256": hashlib.sha256(args.pairs.read_bytes()).hexdigest(),
            "pairs": n,
            "equivalent": sum(eq),
            "nearMiss": n - sum(eq),
        },
        "maxFalseHitRate": args.max_false_hit_rate,
        "recommended": rec,
        "falseHitsByCategoryAtRecommended": (
            false_hits_by_category(sims, eq, [r["category"] for r in pairs], rec["threshold"]) if rec else None
        ),
        "thresholds": rows,
        "pairs": [
            {"id": r["id"], "category": r["category"], "equivalent": e, "similarity": round(s, 4)}
            for r, e, s in zip(pairs, eq, sims)
        ],
    }
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(result, indent=2) + "\n")

    print(f"Wrote {args.out}")
    if rec:
        print(
            f"Recommended threshold {rec['threshold']}: serves {rec['truePositives']}/{rec['positives']} true repeats, "
            f"wrong on {rec['falsePositives']}/{rec['negatives']} near-misses "
            f"(95% upper bound {rec['nearMissFalseHitRate95'][1]:.1%})."
        )
    else:
        print(f"No threshold keeps the near-miss false-hit rate's 95% upper bound under {args.max_false_hit_rate:.0%}. "
              "Do not enable the semantic cache for this traffic, or add more labeled pairs.")


if __name__ == "__main__":
    main()
