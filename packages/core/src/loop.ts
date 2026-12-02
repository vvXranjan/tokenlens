import { textSimilarity } from "./similarity";

/**
 * One step of an agent run, as the loop detector sees it. Callers pass
 * hashes, not raw content (see apps/web/src/proxy/hash.ts), so no prompt
 * text needs to be stored to detect loops.
 */
export interface AgentStep {
  /** Tool the model called in this step, if any. */
  toolName?: string;
  /** Hash of the normalized tool arguments. */
  argsHash?: string;
  /** Hash of the tool result, once known. */
  resultHash?: string;
  /** Assistant text for this step, used only for near-duplicate checks. */
  output?: string;
}

export interface LoopConfig {
  /** How many recent steps the repeated-call check looks at. */
  window: number;
  /** Same tool + same args this many times inside the window trips. */
  identicalCallLimit: number;
  /** Longest repeating pattern (in steps) the cycle check looks for. */
  maxCyclePeriod: number;
  /** A pattern repeating this many times at the end of the run trips. */
  cycleRepeatLimit: number;
  /** Two outputs at or above this trigram similarity count as the same. */
  similarityThreshold: number;
  /** This many near-identical consecutive outputs trips. */
  similarOutputLimit: number;
  /** This many steps in a row that add nothing new trips. */
  noProgressLimit: number;
  /** Combined score (0..1) at or above this trips even if no single check does. */
  combinedTripScore: number;
}

export const DEFAULT_LOOP_CONFIG: LoopConfig = {
  window: 10,
  identicalCallLimit: 4,
  maxCyclePeriod: 4,
  cycleRepeatLimit: 3,
  similarityThreshold: 0.9,
  similarOutputLimit: 3,
  noProgressLimit: 6,
  combinedTripScore: 0.75,
};

export type LoopSignalType =
  | "repeated_call"
  | "cycle"
  | "similar_outputs"
  | "no_progress";

export interface LoopSignal {
  type: LoopSignalType;
  /** What was measured, e.g. how many identical calls. */
  value: number;
  /** The value at which this check trips on its own. */
  limit: number;
  /** value / limit, capped at 1. */
  ratio: number;
  /** Human-readable pattern for the incident view, e.g. "search → fetch". */
  pattern: string | null;
}

export interface LoopVerdict {
  tripped: boolean;
  /** Mean of the four ratios, 0..1. */
  score: number;
  /** Why it tripped: a single check at its limit, or the combined score. */
  reason: "signal_limit" | "combined_score" | null;
  signals: LoopSignal[];
}

function signal(
  type: LoopSignalType,
  value: number,
  limit: number,
  pattern: string | null,
): LoopSignal {
  return { type, value, limit, ratio: Math.min(value / limit, 1), pattern };
}

const callKey = (s: AgentStep) =>
  s.toolName === undefined ? null : `${s.toolName}\u0000${s.argsHash ?? ""}`;

/** What a step "did": tool + args + result, or its text if no tool. */
function stateKey(s: AgentStep): string | null {
  if (s.toolName !== undefined) {
    return `tool\u0000${s.toolName}\u0000${s.argsHash ?? ""}\u0000${s.resultHash ?? ""}`;
  }
  if (s.output !== undefined && s.output.trim().length > 0) {
    return `text\u0000${s.output.toLowerCase().replace(/\s+/g, " ").trim()}`;
  }
  return null;
}

const label = (s: AgentStep) => s.toolName ?? "text";

/** Most frequent tool+args pair in the last `window` steps. */
export function repeatedCallSignal(steps: AgentStep[], c: LoopConfig): LoopSignal {
  const counts = new Map<string, { n: number; tool: string }>();
  for (const s of steps.slice(-c.window)) {
    const key = callKey(s);
    if (key === null) continue;
    const entry = counts.get(key) ?? { n: 0, tool: s.toolName ?? "" };
    entry.n++;
    counts.set(key, entry);
  }
  let best: { n: number; tool: string } | undefined;
  for (const e of counts.values()) if (!best || e.n > best.n) best = e;
  return signal(
    "repeated_call",
    best?.n ?? 0,
    c.identicalCallLimit,
    best && best.n > 1 ? `${best.tool} ×${best.n}` : null,
  );
}

/**
 * Looks for the end of the run being the same block of 2..maxCyclePeriod
 * steps (tool, args and result all equal) repeated back to back, e.g.
 * search → read → search → read. Reports the period with the most repeats.
 *
 * Period 1 (one call repeated) is left to repeatedCallSignal. Counting it
 * here too made a lower limit win: in agent benchmark b2, an agent retrying
 * a timed-out tool 3 times and then correctly giving up was flagged.
 */
export function cycleSignal(steps: AgentStep[], c: LoopConfig): LoopSignal {
  const keys = steps.map(stateKey);
  let bestRepeats = 0;
  let bestPattern: string | null = null;
  for (let p = 2; p <= c.maxCyclePeriod && p <= keys.length; p++) {
    const block = keys.slice(-p);
    if (block.some((k) => k === null)) continue;
    // A block of one step repeated (A → A) is a retry streak, not a cycle.
    if (block.every((k) => k === block[0])) continue;
    let repeats = 1;
    for (let end = keys.length - p; end - p >= 0; end -= p) {
      const prev = keys.slice(end - p, end);
      if (prev.every((k, i) => k === block[i])) repeats++;
      else break;
    }
    if (repeats >= 2 && repeats > bestRepeats) {
      bestRepeats = repeats;
      bestPattern = steps.slice(-p).map(label).join(" → ");
    }
  }
  return signal("cycle", bestRepeats, c.cycleRepeatLimit, bestPattern);
}

/** Streak of near-identical outputs at the end of the run (text steps only). */
export function similarOutputSignal(steps: AgentStep[], c: LoopConfig): LoopSignal {
  const outputs = steps
    .map((s) => s.output)
    .filter((o): o is string => o !== undefined && o.trim().length > 0);
  let streak = outputs.length > 0 ? 1 : 0;
  for (let i = outputs.length - 1; i > 0; i--) {
    if (textSimilarity(outputs[i]!, outputs[i - 1]!) >= c.similarityThreshold) streak++;
    else break;
  }
  const value = streak >= 2 ? streak : 0;
  return signal("similar_outputs", value, c.similarOutputLimit, value > 0 ? `${value} near-identical outputs` : null);
}

/** Steps in a row at the end of the run whose state was already seen. */
export function noProgressSignal(steps: AgentStep[], c: LoopConfig): LoopSignal {
  const keys = steps.map(stateKey);
  const seenBefore: boolean[] = [];
  const seen = new Set<string>();
  for (const k of keys) {
    seenBefore.push(k !== null && seen.has(k));
    if (k !== null) seen.add(k);
  }
  let streak = 0;
  for (let i = keys.length - 1; i >= 0; i--) {
    if (keys[i] === null) continue; // steps with nothing to compare are neutral
    if (seenBefore[i]) streak++;
    else break;
  }
  return signal("no_progress", streak, c.noProgressLimit, streak > 0 ? `${streak} steps with no new state` : null);
}

/**
 * Deterministic loop check over a run's step history. Trips when any one
 * check reaches its limit, or when the mean ratio of all four reaches
 * `combinedTripScore` (several checks close to their limits at once).
 */
export function detectLoop(
  steps: AgentStep[],
  config: Partial<LoopConfig> = {},
): LoopVerdict {
  const c = { ...DEFAULT_LOOP_CONFIG, ...config };
  const signals = [
    repeatedCallSignal(steps, c),
    cycleSignal(steps, c),
    similarOutputSignal(steps, c),
    noProgressSignal(steps, c),
  ];
  const score = signals.reduce((sum, s) => sum + s.ratio, 0) / signals.length;
  const atLimit = signals.some((s) => s.ratio >= 1);
  const tripped = atLimit || score >= c.combinedTripScore;
  return {
    tripped,
    score: Math.round(score * 1000) / 1000,
    reason: atLimit ? "signal_limit" : tripped ? "combined_score" : null,
    signals,
  };
}
