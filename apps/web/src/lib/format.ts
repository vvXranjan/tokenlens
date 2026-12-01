/** Display helpers. Money is stored as integer micro-USD everywhere. */

export function formatUsd(microUsd: number): string {
  const usd = microUsd / 1_000_000;
  if (usd === 0) return "$0";
  // Small amounts keep two significant digits, e.g. $0.000062, not $0.0001.
  if (Math.abs(usd) < 0.01) return `$${usd.toFixed(Math.max(4, 1 - Math.floor(Math.log10(Math.abs(usd)))))}`;
  return `$${usd.toFixed(2)}`;
}

export function formatTokens(n: number | null | undefined): string {
  if (n === null || n === undefined) return "—";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1000)}k`;
  return n.toLocaleString("en-US");
}

export function formatPercent(share: number): string {
  return `${Math.round(share * 100)}%`;
}

export function formatDate(d: Date | string): string {
  return new Date(d).toISOString().slice(0, 16).replace("T", " ") + " UTC";
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: string) => UUID.test(s);

export const SEGMENT_LABELS: Record<string, string> = {
  system: "System prompt",
  tool_schema: "Tool / MCP schemas",
  history: "Conversation history",
  rag_chunk: "Retrieved chunks",
  tool_output: "Tool outputs",
  retry_error: "Error text",
  reasoning: "Reasoning",
};

export const LEAK_LABELS: Record<string, string> = {
  resent_tool_schemas: "Tool schemas sent again",
  error_text: "Error text in context",
  resent_history: "History re-sent",
  tool_output: "Tool output",
};

export const CACHE_ISSUE_LABELS: Record<string, string> = {
  volatile_in_prefix: "Changing values in the static prefix",
  system_changed: "System prompt changed mid-run",
  tools_reordered: "Tools sent in a different order",
  tools_changed: "Tool list changed mid-run",
  system_not_first: "Instructions after the conversation",
  unexplained_miss: "Cache miss with a matching prefix",
  below_minimum: "Too short to cache",
};

export const INCIDENT_LABELS: Record<string, string> = {
  loop_detected: "Loop",
  budget_exceeded: "Budget",
  step_limit_exceeded: "Step limit",
  tool_denied: "Tool denied",
  approval_required: "Needs approval",
  secret_detected: "Secret in prompt",
};
