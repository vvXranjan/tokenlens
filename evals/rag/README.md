# RAG evaluation

Two parts, both deterministic (no LLM judge):

1. **Live, in the proxy.** Mark retrieved context in your prompt with
   `<doc id="...">...</doc>` tags (or send it in a message with
   `"name": "rag"`). TokenLens then records, per call, which chunks the
   answer used, the estimated tokens spent on unused chunks, and PASS/FLAG
   for each answer sentence. See the **RAG** page.
2. **Offline, here.** Retrieval recall@k, precision@k and MRR against gold
   chunk ids you label, plus the same answer checks.

```bash
pytest evals/rag -q
python evals/rag/evaluate.py --data evals/rag/example.jsonl   # format demo only
python evals/rag/evaluate.py --data path/to/your_labeled_set.jsonl --k 5
```

`example.jsonl` has two rows to show the format. Do not quote its numbers.
Build a real set by logging retrieved chunks + answers from your own RAG
agent (for example the Smart ATS or CFR checker) and labeling which chunk
ids actually answer each question.

**Limits of the answer check:** it compares content words, so it misses
support that is paraphrased and can be fooled by shared boilerplate. Treat
FLAG as "look at this", not "this is wrong".
