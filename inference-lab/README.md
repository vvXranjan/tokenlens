# Inference Tradeoff Lab

Benchmarks one small open model on vLLM under several serving
configurations and writes `results/inference-lab.json`, shown on the
dashboard's **Inference lab** page.

| Config | What changes |
|---|---|
| baseline | default vLLM |
| prefix_cache | `--enable-prefix-caching` (all prompts share a long policy prefix) |
| kv_fp8 | `--kv-cache-dtype fp8` |
| awq | AWQ 4-bit weights (`--awq-model`) |
| spec_ngram | n-gram speculative decoding via `--speculative-config` |
| awq_kv_fp8 | both |

Measured per config: TTFT and inter-token latency (p50/p95), output
tokens/s and requests/s at each concurrency level, KV-cache capacity from
vLLM's startup log, and accuracy on 60 generated tasks with computed
answers (arithmetic, reversal, max of a list; temperature 0).

## Hypotheses to test, not assume

- Speculative decoding helps latency most at low concurrency and its
  benefit shrinks as batches grow.
- Quantization mainly frees memory (more KV cache) and may raise
  throughput, with some quality risk.
- Prefix caching cuts TTFT when prompts share a long prefix.

## Run

Needs an NVIDIA GPU. Free options (limits change, check first): Google
Colab or Kaggle notebooks (T4 class). Some features need newer GPUs, for
example FP8 KV cache support depends on the GPU and vLLM version; a
config that fails to start is recorded with its error and the log file.

```bash
pip install -r inference-lab/requirements.txt
pytest inference-lab -q
python inference-lab/run_matrix.py \
  --model Qwen/Qwen2.5-1.5B-Instruct \
  --awq-model Qwen/Qwen2.5-1.5B-Instruct-AWQ \
  --concurrency 1 8 32 --requests 64
```

Check the model ids exist and fit your GPU first. Commit
`results/inference-lab.json` with the GPU name in the message. Quote
numbers only from that file, with the GPU and vLLM version.
