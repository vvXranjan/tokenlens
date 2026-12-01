import { offeredToolNames } from "./guardrails";
import { asMessages, messageText } from "./messages";

/**
 * Prompt-cache analysis. Provider prompt caches only reuse an exact
 * prefix, so anything that changes near the start of the prompt (a
 * timestamp in the system prompt, a reordered tool list) forces a miss.
 */

export type VolatileKind = "timestamp" | "date" | "uuid" | "epoch" | "random_id";

const VOLATILE: [VolatileKind, RegExp][] = [
  ["timestamp", /\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}|\b\d{1,2}:\d{2}:\d{2}\b/],
  ["uuid", /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i],
  ["epoch", /\b1[6-9]\d{8}(\d{3})?\b/],
  ["random_id", /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{24,}\b/i],
  ["date", /\b\d{4}-\d{2}-\d{2}\b/],
];

/** Which volatile-looking values a text contains (kinds only, no text). */
export function volatileKinds(text: string): VolatileKind[] {
  const found = VOLATILE.filter(([, re]) => re.test(text)).map(([k]) => k);
  // A full timestamp already implies a date.
  return found.includes("timestamp") ? found.filter((k) => k !== "date") : found;
}

/** Stored per request in requests.prompt_findings. Hashes and kinds only. */
export interface PromptFindings {
  version: 1;
  /** Hash of tool names in the order sent; null when no tools. */
  toolsOrderHash: string | null;
  /** Hash of tool names sorted; equal set + different order = reordered. */
  toolsSetHash: string | null;
  /** Volatile values found in the parts that should be static. */
  volatile: { where: "system" | "tools"; kinds: VolatileKind[] }[];
  /** A system/developer message comes after conversation messages. */
  systemNotFirst: boolean;
}

export function analyzePromptPrefix(
  body: Record<string, unknown>,
  hash: (text: string) => string,
): PromptFindings {
  const tools = offeredToolNames(body);
  const volatile: PromptFindings["volatile"] = [];

  const toolsText = JSON.stringify(body.tools ?? body.functions ?? "");
  const toolKinds = tools.length > 0 ? volatileKinds(toolsText) : [];
  if (toolKinds.length > 0) volatile.push({ where: "tools", kinds: toolKinds });

  const messages = asMessages(body.messages);
  const isSystem = (r?: string) => r === "system" || r === "developer";
  const systemText = messages.filter((m) => isSystem(m.role)).map((m) => messageText(m.content)).join("\n");
  const systemKinds = volatileKinds(systemText);
  if (systemKinds.length > 0) volatile.push({ where: "system", kinds: systemKinds });

  const firstOther = messages.findIndex((m) => !isSystem(m.role));
  const lastSystem = messages.map((m) => isSystem(m.role)).lastIndexOf(true);

  return {
    version: 1,
    toolsOrderHash: tools.length > 0 ? hash(tools.join("\n")) : null,
    toolsSetHash: tools.length > 0 ? hash([...tools].sort().join("\n")) : null,
    volatile,
    systemNotFirst: firstOther !== -1 && lastSystem > firstOther,
  };
}

export interface CacheRequestInput {
  providerInputTokens: number | null;
  providerCachedInputTokens: number | null;
  findings: PromptFindings | null;
  /** content_hash of the request's system segment, if any. */
  systemHash: string | null;
  /** content_hash of the request's tool_schema segment, if any. */
  toolSchemaHash: string | null;
}

export type CacheIssueKind =
  | "volatile_in_prefix"
  | "system_changed"
  | "tools_reordered"
  | "tools_changed"
  | "system_not_first"
  | "unexplained_miss"
  | "below_minimum";

export interface CacheIssue {
  kind: CacheIssueKind;
  /** How many requests in the run show it. */
  requests: number;
  detail: string;
  advice: string;
}

export interface CacheReport {
  /** Requests that reported usage. */
  measuredRequests: number;
  inputTokens: number;
  cachedInputTokens: number;
  /** cached / input over measured requests; null if nothing measured. */
  hitRate: number | null;
  issues: CacheIssue[];
  /** Static-first order that keeps the cacheable prefix stable. */
  suggestedLayout: string[];
}

export const SUGGESTED_LAYOUT = [
  "Tool definitions, in a fixed order",
  "System prompt with no timestamps, IDs or per-user data",
  "Stable reference material (docs, few-shot examples)",
  "Conversation history (append only)",
  "Dynamic values (current time, request ID, user data) in the latest user message",
];

const ADVICE: Record<CacheIssueKind, string> = {
  volatile_in_prefix:
    "Move timestamps, IDs and per-request values out of the system prompt and tool descriptions into the latest user message.",
  system_changed:
    "The system prompt changed between calls in this run, so every later token missed the cache. Keep it identical for the whole run.",
  tools_reordered:
    "The same tools were sent in a different order. Sort tools by name (or keep one fixed order) before sending.",
  tools_changed:
    "The tool list changed mid-run. If possible, send the same tool set every call and restrict use with tool_choice instead.",
  system_not_first:
    "A system/developer message appears after conversation messages. Put all instructions first so they are part of the shared prefix.",
  unexplained_miss:
    "The prefix matched the previous call but nothing was cached. The cache entry may have expired or been evicted; long gaps between calls make this more likely.",
  below_minimum:
    "These prompts are shorter than the provider's minimum cacheable length, so they can never be cached. That is fine for small calls.",
};

/**
 * Explains a run's prompt-cache behaviour from stored hashes, findings
 * and the provider's own cached_tokens. `minCacheableTokens` comes from
 * the provider docs (1,024 for recent OpenAI models; verify per model).
 */
export function analyzeCacheRun(
  requests: CacheRequestInput[],
  minCacheableTokens = 1024,
): CacheReport {
  const counts: Record<CacheIssueKind, number> = {
    volatile_in_prefix: 0,
    system_changed: 0,
    tools_reordered: 0,
    tools_changed: 0,
    system_not_first: 0,
    unexplained_miss: 0,
    below_minimum: 0,
  };
  const volatileSeen = new Set<string>();
  let measured = 0;
  let input = 0;
  let cached = 0;

  requests.forEach((r, i) => {
    if (r.providerInputTokens !== null) {
      measured++;
      input += r.providerInputTokens;
      cached += r.providerCachedInputTokens ?? 0;
      if (r.providerInputTokens < minCacheableTokens) counts.below_minimum++;
    }
    const f = r.findings;
    if (f && f.volatile.length > 0) {
      counts.volatile_in_prefix++;
      for (const v of f.volatile) for (const k of v.kinds) volatileSeen.add(`${k} in ${v.where}`);
    }
    if (f?.systemNotFirst) counts.system_not_first++;

    const prev = requests[i - 1];
    if (!prev) return;
    if (prev.systemHash !== null && r.systemHash !== null && prev.systemHash !== r.systemHash) counts.system_changed++;
    const pf = prev.findings;
    if (pf?.toolsSetHash && f?.toolsSetHash) {
      if (pf.toolsSetHash !== f.toolsSetHash) counts.tools_changed++;
      else if (pf.toolsOrderHash !== f.toolsOrderHash) counts.tools_reordered++;
    }
    const samePrefix = prev.systemHash === r.systemHash && prev.toolSchemaHash === r.toolSchemaHash;
    if (
      samePrefix &&
      r.providerInputTokens !== null &&
      r.providerInputTokens >= minCacheableTokens &&
      (prev.providerInputTokens ?? 0) >= minCacheableTokens &&
      (r.providerCachedInputTokens ?? 0) === 0
    ) {
      counts.unexplained_miss++;
    }
  });

  const detail: Record<CacheIssueKind, string> = {
    volatile_in_prefix: `Found ${[...volatileSeen].sort().join(", ")}.`,
    system_changed: "System prompt hash differed from the previous call.",
    tools_reordered: "Same tool names, different order.",
    tools_changed: "Tool names differed from the previous call.",
    system_not_first: "Instructions placed after the conversation started.",
    unexplained_miss: `Same system prompt and tools as the previous call, at least ${minCacheableTokens} input tokens, 0 cached.`,
    below_minimum: `Under ${minCacheableTokens} input tokens.`,
  };

  const order: CacheIssueKind[] = [
    "volatile_in_prefix",
    "system_changed",
    "tools_reordered",
    "tools_changed",
    "system_not_first",
    "unexplained_miss",
    "below_minimum",
  ];
  return {
    measuredRequests: measured,
    inputTokens: input,
    cachedInputTokens: cached,
    hitRate: input > 0 ? cached / input : null,
    issues: order
      .filter((k) => counts[k] > 0)
      .map((kind) => ({ kind, requests: counts[kind], detail: detail[kind], advice: ADVICE[kind] })),
    suggestedLayout: SUGGESTED_LAYOUT,
  };
}
