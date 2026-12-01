import { TradeoffLab } from "./tradeoff-chart";

export default function CacheLabPage() {
  return (
    <>
      <h1>Cache lab</h1>
      <p className="sub">
        A semantic cache saves a whole call when two queries mean the same thing, and returns a confident wrong answer when they only look the same.
        This is the measured tradeoff from the offline experiment in <code>evals/semantic_cache</code>.
      </p>
      <TradeoffLab />
    </>
  );
}
