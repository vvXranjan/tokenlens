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
      <h2>Using the cache</h2>
      <p className="note">
        The proxy&apos;s semantic cache is off until you set <code>SEMANTIC_CACHE_THRESHOLD</code> (use the recommended value above), and then only
        answers requests that send <code>X-TokenLens-Semantic-Cache: on</code>. It never caches tool calls, per-user requests or multi-choice requests,
        and only compares questions with the same model and earlier conversation. Each lookup makes one embedding call with the caller&apos;s key; its cost is added to the request (priced if the embedding model is in pricing.ts).
      </p>
    </>
  );
}
