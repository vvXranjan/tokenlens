// Live spend counters live in Redis (hot path, checked before every forwarded
// call). Postgres requests.cost_micro_usd is the source of truth. A periodic
// job sums Postgres per run/agent and passes both numbers here.

export interface SpendReconciliation {
  redisMicroUsd: number;
  postgresMicroUsd: number;
  /** redis - postgres. Positive: Redis over-counted. Negative: it under-counted. */
  driftMicroUsd: number;
  withinTolerance: boolean;
  /** Always the Postgres figure; Redis should be reset to this. */
  authoritativeMicroUsd: number;
}

export function reconcileSpend(
  redisMicroUsd: number,
  postgresMicroUsd: number,
  toleranceMicroUsd = 0,
): SpendReconciliation {
  for (const [name, v] of [
    ["redisMicroUsd", redisMicroUsd],
    ["postgresMicroUsd", postgresMicroUsd],
    ["toleranceMicroUsd", toleranceMicroUsd],
  ] as const) {
    if (!Number.isSafeInteger(v) || v < 0) {
      throw new RangeError(`${name} must be a non-negative integer (micro-USD)`);
    }
  }
  const driftMicroUsd = redisMicroUsd - postgresMicroUsd;
  return {
    redisMicroUsd,
    postgresMicroUsd,
    driftMicroUsd,
    withinTolerance: Math.abs(driftMicroUsd) <= toleranceMicroUsd,
    authoritativeMicroUsd: postgresMicroUsd,
  };
}
