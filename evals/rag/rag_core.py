"""Deterministic RAG metrics. No model calls, so results are reproducible.

Retrieval (needs gold chunk ids per question):
  recall@k     share of gold chunks that appear in the top k retrieved
  precision@k  share of the top k retrieved that are gold
  MRR          1 / rank of the first gold chunk (0 if none)

Answer (word-overlap attribution, same rules as packages/core/src/rag.ts):
  chunk use    a chunk is used if some answer sentence draws on it
  PASS/FLAG    an answer sentence passes if one chunk covers enough of it
"""
from __future__ import annotations

import re
import unicodedata
from typing import Sequence

STOP = set(
    "a an and are as at be been but by can could did do does for from had has have he her his how i if in into is it its "
    "may might more most no not of on or our she should so some such than that the their them then there these they this "
    "those to too us was we were what when where which who why will with would you your about also any each just only "
    "other over same very".split()
)
WORD = re.compile(r"[^\W_][\w'.-]*", re.UNICODE)

USE_THRESHOLD = 0.5
PASS_THRESHOLD = 0.6


def content_words(text: str) -> set[str]:
    words = WORD.findall(unicodedata.normalize("NFKC", text.lower()))
    cleaned = (re.sub(r"[.'-]+$", "", w) for w in words)
    return {w for w in cleaned if len(w) > 1 and w not in STOP}


def split_sentences(text: str) -> list[str]:
    parts = re.split(r"(?<=[.!?])\s+|\n+", text)
    return [p.strip() for p in parts if len(content_words(p)) >= 3]


def support(sentence: set[str], chunk: set[str]) -> float:
    if not sentence:
        return 0.0
    return len(sentence & chunk) / len(sentence)


def answer_attribution(chunks: Sequence[str], answer: str) -> dict:
    chunk_words = [content_words(c) for c in chunks]
    sentences = [content_words(s) for s in split_sentences(answer)]
    best = [0.0] * len(chunks)
    passed = 0
    for s in sentences:
        top = 0.0
        for i, cw in enumerate(chunk_words):
            v = support(s, cw)
            best[i] = max(best[i], v)
            top = max(top, v)
        if top >= PASS_THRESHOLD:
            passed += 1
    return {
        "used": [b >= USE_THRESHOLD for b in best],
        "sentences": len(sentences),
        "pass": passed,
    }


def retrieval_metrics(retrieved_ids: Sequence[str], gold_ids: Sequence[str], k: int) -> dict:
    top = list(retrieved_ids)[:k]
    gold = set(gold_ids)
    hits = [i for i in top if i in gold]
    rr = 0.0
    for rank, cid in enumerate(retrieved_ids, start=1):
        if cid in gold:
            rr = 1.0 / rank
            break
    return {
        "recall": len(set(hits)) / len(gold) if gold else 0.0,
        "precision": len(hits) / len(top) if top else 0.0,
        "rr": rr,
    }


def evaluate(rows: list[dict], k: int) -> dict:
    """rows: {id, question, retrieved: [{id, text}], gold: [ids], answer}."""
    if not rows:
        raise ValueError("no rows")
    rec = prec = rr = 0.0
    used = retrieved = sentences = passed = gold_total = 0
    per_question = []
    for r in rows:
        ids = [c["id"] for c in r["retrieved"]]
        m = retrieval_metrics(ids, r["gold"], k)
        a = answer_attribution([c["text"] for c in r["retrieved"]], r.get("answer", ""))
        rec += m["recall"]
        prec += m["precision"]
        rr += m["rr"]
        used += sum(a["used"])
        retrieved += len(ids)
        sentences += a["sentences"]
        passed += a["pass"]
        gold_total += len(r["gold"])
        per_question.append(
            {
                "id": r["id"],
                "recallAtK": m["recall"],
                "precisionAtK": m["precision"],
                "reciprocalRank": m["rr"],
                "unusedChunkIds": [cid for cid, u in zip(ids, a["used"]) if not u],
                "answerSentences": a["sentences"],
                "passSentences": a["pass"],
            }
        )
    n = len(rows)
    return {
        "metrics": {
            "recallAtK": rec / n,
            "precisionAtK": prec / n,
            "mrr": rr / n,
            "chunkUseRate": used / retrieved if retrieved else 0.0,
            "faithfulPassRate": passed / sentences if sentences else 0.0,
        },
        "counts": {"goldChunks": gold_total, "retrievedChunks": retrieved, "answerSentences": sentences},
        "perQuestion": per_question,
    }
