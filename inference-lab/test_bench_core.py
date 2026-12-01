import pytest

from bench_core import (
    kv_cache_tokens_from_log,
    RequestRecord,
    normalize_answer,
    percentile,
    quality_tasks,
    score_quality,
    summarize,
    workload,
)


def test_percentile():
    assert percentile([], 50) is None
    assert percentile([5.0], 95) == 5.0
    assert percentile([1, 2, 3, 4], 50) == pytest.approx(2.5)
    assert percentile([10, 20, 30, 40, 50], 95) == pytest.approx(48)


def test_summarize_ttft_itl_and_throughput():
    recs = [
        RequestRecord(ok=True, start=0.0, first_token=0.1, end=1.1, output_tokens=11),  # itl 100 ms
        RequestRecord(ok=True, start=0.0, first_token=0.3, end=0.8, output_tokens=6),  # itl 100 ms
        RequestRecord(ok=False, start=0.0, first_token=None, end=0.2, output_tokens=0),
    ]
    s = summarize(recs, wall_seconds=2.0)
    assert s["requests"] == 3 and s["errors"] == 1
    assert s["ttftMsP50"] == pytest.approx(200)
    assert s["itlMsP50"] == pytest.approx(100)
    assert s["outputTokensPerSec"] == pytest.approx(17 / 2)
    assert s["requestsPerSec"] == pytest.approx(1.0)


def test_workload_is_deterministic_and_shares_a_prefix():
    a, b = workload(5, seed=1), workload(5, seed=1)
    assert a == b
    assert all(p.startswith("You are a support assistant") for p in a)
    assert not workload(2, shared_prefix=False)[0].startswith("You are")


def test_quality_tasks_have_computed_answers():
    tasks = quality_tasks(9)
    mult = tasks[0]
    a, b = [int(x) for x in mult["prompt"].split("What is ")[1].split("?")[0].split(" * ")]
    assert mult["answer"] == str(a * b)
    assert tasks[1]["answer"] == tasks[1]["prompt"].split("'")[1][::-1]


def test_scoring_is_lenient_on_formatting_only():
    assert normalize_answer(" The answer is 1,204. ") == "1204"
    tasks = [{"answer": "1204"}, {"answer": "nretnal"}]
    assert score_quality(tasks, ["1204", "Nretnal!"]) == {"tasks": 2, "correct": 2, "accuracy": 1.0}
    assert score_quality(tasks, ["1205", "lantern"])["correct"] == 0


def test_kv_cache_tokens_from_log():
    log = "INFO ... GPU KV cache size: 123,456 tokens\nINFO later"
    assert kv_cache_tokens_from_log(log) == 123456
    assert kv_cache_tokens_from_log("nothing here") is None
