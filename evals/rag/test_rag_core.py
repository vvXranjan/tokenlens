import pytest

from rag_core import answer_attribution, content_words, evaluate, retrieval_metrics, split_sentences

REFUND = "Refunds are issued to the original payment method within 5 business days after the return is received."
SHIP = "Standard shipping takes 3 to 7 business days. Express shipping arrives in 1 to 2 days."


def test_content_words_matches_typescript_rules():
    assert content_words("The refund is in 5 days, OK?") == {"refund", "days", "ok"}


def test_split_sentences_drops_filler():
    assert split_sentences("Sure! Refunds take five business days. Thanks.") == ["Refunds take five business days."]


def test_retrieval_metrics():
    m = retrieval_metrics(["a", "b", "c"], ["b", "z"], k=2)
    assert m == {"recall": 0.5, "precision": 0.5, "rr": 0.5}
    assert retrieval_metrics(["a"], ["z"], k=5)["rr"] == 0.0


def test_answer_attribution_marks_used_and_flags_unsupported():
    a = answer_attribution(
        [REFUND, SHIP],
        "Refunds go back to the original payment method within 5 business days after the return is received. "
        "You also get a free gift card for the trouble caused.",
    )
    assert a == {"used": [True, False], "sentences": 2, "pass": 1}


def test_evaluate_aggregates():
    rows = [
        {"id": "1", "retrieved": [{"id": "r", "text": REFUND}, {"id": "s", "text": SHIP}], "gold": ["r"],
         "answer": "Refunds go to the original payment method within 5 business days after the return is received."},
        {"id": "2", "retrieved": [{"id": "s", "text": SHIP}], "gold": ["x"], "answer": ""},
    ]
    r = evaluate(rows, k=2)
    assert r["metrics"]["recallAtK"] == pytest.approx(0.5)
    assert r["metrics"]["mrr"] == pytest.approx(0.5)
    assert r["metrics"]["chunkUseRate"] == pytest.approx(1 / 3)
    assert r["perQuestion"][0]["unusedChunkIds"] == ["s"]


def test_evaluate_rejects_empty():
    with pytest.raises(ValueError):
        evaluate([], k=5)
