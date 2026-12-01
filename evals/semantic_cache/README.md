# Semantic cache: cost saved vs wrong answers

A semantic cache answers a new query with a stored answer when the two
queries embed close together. It saves the whole call when the queries are
truly the same, and returns a confident wrong answer when they only look
the same ("order 10432" vs "order 10423"). This experiment measures both
sides as the similarity threshold moves.

## Data

`pairs.jsonl`: 100 hand-written pairs (v0).

- 50 equivalent: paraphrases, formatting changes, filler words.
- 50 near-miss: one detail changes the answer (number, entity, negation,
  direction, time, unit, action, scope, version, format, audience).

Near-misses are adversarial on purpose, so the false-hit rate here is a
worst case, not a forecast for real traffic. Review the labels before
quoting results, and add pairs from your own traffic when you can: 50 per
class gives wide intervals (0 false hits out of 50 still has a 95% upper
bound around 7%).

## Run

```bash
cd ~/Projects/tokenlens
python -m venv .venv && source .venv/bin/activate
pip install -r evals/semantic_cache/requirements.txt
pytest evals/semantic_cache -q
python evals/semantic_cache/sweep.py            # free, local model
# optional, uses your key: python evals/semantic_cache/sweep.py --backend openai
```

Output: `results/semantic-cache-sweep.json`, shown on the dashboard's
**Cache lab** page. Commit it with the model name in the message.

## Reading the result

- **Repeat hit rate**: share of true repeats served from cache, i.e. calls saved.
- **Near-miss false-hit rate**: share of look-alike queries given a wrong answer, with a 95% interval.
- **Recommended threshold**: the lowest threshold whose interval upper
  bound stays under `--max-false-hit-rate` (default 5%). If none does, the
  script says so: that is a valid result and means "don't turn it on".

Embedding cost and latency of the lookup are not counted as savings.
