interface Signal {
  type: string;
  value: number;
  limit: number;
  pattern: string | null;
}

const SIGNAL_LABELS: Record<string, string> = {
  repeated_call: "Repeated call",
  cycle: "Cycle",
  similar_outputs: "Similar outputs",
  no_progress: "No progress",
};

const usd = (micro: unknown) => (typeof micro === "number" ? `$${(micro / 1_000_000).toFixed(4)}` : "?");

/** What triggered an incident. Tolerant of older or partial rows. */
export function IncidentSignals({ detail, type }: { detail: unknown; type?: string }) {
  const d = (detail ?? {}) as Record<string, unknown>;
  if (type === undefined || type === "loop_detected") {
    const signals = d.signals as Signal[] | undefined;
    if (!Array.isArray(signals) || signals.length === 0) return <span className="note">—</span>;
    return (
      <div>
        {signals.map((s) => (
          <div key={s.type}>
            <strong>{SIGNAL_LABELS[s.type] ?? s.type}</strong> {s.value}/{s.limit}
            {s.pattern && <span className="note"> · {s.pattern}</span>}
          </div>
        ))}
      </div>
    );
  }
  if (type === "tool_denied" && Array.isArray(d.deniedTools)) return <span>Offered {d.deniedTools.join(", ")}</span>;
  if (type === "step_limit_exceeded") return <span>{String(d.steps)}/{String(d.limit)} steps used</span>;
  if (type === "budget_exceeded") {
    return (
      <span>
        {d.scope === "agent" ? "Agent" : "Run"} spent {usd(d.spentMicroUsd)} of {usd(d.limitMicroUsd)}
      </span>
    );
  }
  if (type === "secret_detected" && Array.isArray(d.findings)) {
    const list = (d.findings as { kind: string; where: string }[]).map((f) => `${f.kind.replace(/_/g, " ")} in ${f.where.replace("_", " ")}`);
    return <span>{list.join(", ")}</span>;
  }
  if (type === "approval_required") return <span>Spent {usd(d.spentMicroUsd)}, threshold {usd(d.thresholdMicroUsd)}</span>;
  return <span className="note">—</span>;
}
