"""Offline RAG evaluation: retrieval recall/precision/MRR against labeled
gold chunks, plus which retrieved chunks the answer used and PASS/FLAG
per answer sentence. Writes results/rag-eval.json for the RAG page.

    python evals/rag/evaluate.py --data evals/rag/your_set.jsonl --k 5

Each JSONL row: {"id", "question", "retrieved": [{"id", "text"}, ...] in
rank order, "gold": [chunk ids that answer the question], "answer"}.
Export rows from your own RAG system; example.jsonl only shows the format.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from rag_core import evaluate  # noqa: E402

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--data", type=Path, required=True)
    p.add_argument("--k", type=int, default=5)
    p.add_argument("--out", type=Path, default=REPO / "results" / "rag-eval.json")
    args = p.parse_args()

    rows = [json.loads(line) for line in args.data.read_text().splitlines() if line.strip()]
    for r in rows:
        missing = {"id", "retrieved", "gold"} - r.keys()
        if missing:
            sys.exit(f"{r.get('id', '?')}: missing {missing}")
    report = evaluate(rows, args.k)
    data_file = args.data.resolve()
    result = {
        "schema": 1,
        "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "dataset": {
            "file": str(data_file.relative_to(REPO)) if data_file.is_relative_to(REPO) else data_file.name,
            "questions": len(rows),
            "sha256": hashlib.sha256(args.data.read_bytes()).hexdigest(),
        },
        "k": args.k,
        **report,
    }
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(result, indent=2) + "\n")
    m = report["metrics"]
    print(f"Wrote {args.out}")
    print(
        f"recall@{args.k} {m['recallAtK']:.2f} · precision@{args.k} {m['precisionAtK']:.2f} · MRR {m['mrr']:.2f} · "
        f"chunks used {m['chunkUseRate']:.0%} · sentences PASS {m['faithfulPassRate']:.0%} ({len(rows)} questions)"
    )


if __name__ == "__main__":
    main()
