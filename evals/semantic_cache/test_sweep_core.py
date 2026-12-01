import math

import numpy as np
import pytest

from sweep_core import (
    cosine_rows,
    false_hits_by_category,
    recommend,
    sweep,
    threshold_grid,
    wilson,
)


def test_cosine_rows_matches_definition():
    a = np.array([[1.0, 0.0], [1.0, 1.0]])
    b = np.array([[0.0, 2.0], [2.0, 2.0]])
    assert cosine_rows(a, b) == pytest.approx([0.0, 1.0])


def test_cosine_rejects_zero_vectors():
    with pytest.raises(ValueError):
        cosine_rows(np.zeros((1, 3)), np.ones((1, 3)))


def test_sweep_counts_per_class():
    sims = [0.99, 0.95, 0.90, 0.96, 0.80]
    eq = [True, True, True, False, False]
    rows = sweep(sims, eq, [0.9, 0.95, 0.97])
    by_t = {r["threshold"]: r for r in rows}
    assert by_t[0.9]["truePositives"] == 3 and by_t[0.9]["falsePositives"] == 1
    assert by_t[0.9]["repeatHitRate"] == pytest.approx(1.0)
    assert by_t[0.9]["nearMissFalseHitRate"] == pytest.approx(0.5)
    assert by_t[0.9]["wrongShareOfServed"] == pytest.approx(0.25)
    assert by_t[0.95]["truePositives"] == 2 and by_t[0.95]["falsePositives"] == 1
    assert by_t[0.97]["truePositives"] == 1 and by_t[0.97]["falsePositives"] == 0
    assert by_t[0.97]["wrongShareOfServed"] == 0.0


def test_rates_fall_as_threshold_rises():
    rng = np.random.default_rng(0)
    sims = rng.uniform(0.5, 1.0, 200)
    eq = rng.uniform(size=200) > 0.5
    rows = sweep(sims, eq, threshold_grid())
    hits = [r["repeatHitRate"] for r in rows]
    falses = [r["nearMissFalseHitRate"] for r in rows]
    assert hits == sorted(hits, reverse=True)
    assert falses == sorted(falses, reverse=True)


def test_sweep_rejects_mismatched_lengths():
    with pytest.raises(ValueError):
        sweep([0.9], [True, False], [0.5])


def test_wilson_interval():
    lo, hi = wilson(0, 50)
    assert lo == 0.0 and 0.06 < hi < 0.08
    lo, hi = wilson(25, 50)
    assert lo < 0.5 < hi
    assert wilson(0, 0) == (0.0, 1.0)


def test_recommend_uses_upper_bound_and_lowest_threshold():
    rows = sweep([0.99, 0.9, 0.85], [True, True, False], [0.8, 0.88, 0.95])
    # One negative only: even 0 false hits has a wide interval, so a strict
    # limit recommends nothing rather than pretending it is safe.
    assert recommend(rows, 0.05) is None
    loose = recommend(rows, 0.99)
    assert loose is not None and loose["threshold"] == 0.88


def test_false_hits_by_category():
    out = false_hits_by_category([0.97, 0.80, 0.99], [False, False, True], ["number", "number", "paraphrase"], 0.95)
    assert out == {"number": {"pairs": 2, "falseHits": 1}}


def test_threshold_grid():
    g = threshold_grid()
    assert g[0] == 0.5 and g[-1] == 0.99 and len(g) == 50
    assert all(math.isclose(b - a, 0.01, abs_tol=1e-9) for a, b in zip(g, g[1:]))
