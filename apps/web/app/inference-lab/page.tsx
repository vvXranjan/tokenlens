import { InferenceResultsView } from "./results-view";

export default function InferenceLabPage() {
  return (
    <>
      <h1>Inference lab</h1>
      <p className="sub">
        One small open model on vLLM under different serving settings: prefix caching, FP8 KV cache, AWQ weights, n-gram speculative decoding.
        Measured offline on a GPU; every number below comes from that run.
      </p>
      <InferenceResultsView />
    </>
  );
}
