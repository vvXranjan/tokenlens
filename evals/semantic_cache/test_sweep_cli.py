"""End-to-end check of sweep.py's output format with a stub embedder.
The stub's numbers are meaningless; only the file shape is tested."""
import json
import sys

import numpy as np

import sweep as sweep_cli


def stub_embed(texts, model):
    rng = np.random.default_rng(42)
    return rng.normal(size=(len(texts), 8))


def test_writes_results_file(tmp_path, monkeypatch):
    out = tmp_path / "result.json"
    monkeypatch.setattr(sweep_cli, "embed_local", stub_embed)
    monkeypatch.setattr(sys, "argv", ["sweep.py", "--out", str(out), "--max-false-hit-rate", "1.0"])
    sweep_cli.main()
    data = json.loads(out.read_text())
    assert data["schema"] == 1
    assert data["dataset"]["pairs"] == 100
    assert data["dataset"]["equivalent"] == 50
    assert len(data["thresholds"]) == 50
    assert len(data["pairs"]) == 100 and "a" not in data["pairs"][0]
    row = data["thresholds"][0]
    for key in ("threshold", "repeatHitRate", "nearMissFalseHitRate", "nearMissFalseHitRate95", "wrongShareOfServed"):
        assert key in row
    assert data["recommended"] is not None
    assert set(data["falseHitsByCategoryAtRecommended"]) <= {
        "number", "version", "entity", "negation", "direction", "time", "unit", "action", "scope", "format", "audience",
    }
