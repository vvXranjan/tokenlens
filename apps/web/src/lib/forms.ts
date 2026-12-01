/** Parsing for dashboard forms. Pure, so it is tested without a browser. */

export class FormError extends Error {}

/** "1.50" → 1_500_000 micro-USD. Empty → null. */
export function parseUsd(value: unknown, field: string): number | null {
  const s = typeof value === "string" ? value.trim().replace(/^\$/, "") : "";
  if (s === "") return null;
  if (!/^\d+(\.\d{1,6})?$/.test(s)) throw new FormError(`${field}: enter dollars like 2 or 0.50`);
  const [whole, frac = ""] = s.split(".");
  return Number(whole) * 1_000_000 + Number(frac.padEnd(6, "0"));
}

export function parsePositiveInt(value: unknown, field: string): number | null {
  const s = typeof value === "string" ? value.trim() : "";
  if (s === "") return null;
  if (!/^\d+$/.test(s) || Number(s) < 1 || Number(s) > 1_000_000) throw new FormError(`${field}: enter a whole number from 1`);
  return Number(s);
}

/** "a, b\nc" → ["a","b","c"]. Empty → null (no list). */
export function parseNameList(value: unknown): string[] | null {
  const s = typeof value === "string" ? value : "";
  const names = [...new Set(s.split(/[,\n]/).map((x) => x.trim()).filter(Boolean))];
  return names.length > 0 ? names : null;
}

export function parseAgentName(value: unknown): string {
  const s = typeof value === "string" ? value.trim() : "";
  if (s === "" || s.length > 200) throw new FormError("Agent name is required ('*' for the default policy)");
  return s;
}

export function parsePeriod(value: unknown): "total" | "daily" | "monthly" {
  if (value === "daily" || value === "monthly" || value === "total") return value;
  throw new FormError("Period must be total, daily or monthly");
}

export interface PolicyInput {
  agentName: string;
  maxStepsPerRun: number | null;
  runBudgetMicroUsd: number | null;
  approvalThresholdMicroUsd: number | null;
  toolAllowlist: string[] | null;
  toolDenylist: string[] | null;
}

export function parsePolicyForm(get: (k: string) => unknown): PolicyInput {
  const p: PolicyInput = {
    agentName: parseAgentName(get("agentName")),
    maxStepsPerRun: parsePositiveInt(get("maxStepsPerRun"), "Max steps per run"),
    runBudgetMicroUsd: parseUsd(get("runBudget"), "Run budget"),
    approvalThresholdMicroUsd: parseUsd(get("approvalThreshold"), "Approval threshold"),
    toolAllowlist: parseNameList(get("toolAllowlist")),
    toolDenylist: parseNameList(get("toolDenylist")),
  };
  const overlap = p.toolAllowlist?.filter((t) => p.toolDenylist?.includes(t)) ?? [];
  if (overlap.length > 0) throw new FormError(`A tool cannot be both allowed and denied: ${overlap.join(", ")}`);
  return p;
}
