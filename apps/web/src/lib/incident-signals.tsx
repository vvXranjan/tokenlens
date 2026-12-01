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

/** Renders the stored loop signals; tolerant of older or partial rows. */
export function IncidentSignals({ detail }: { detail: unknown }) {
  const signals = (detail as { signals?: Signal[] } | null)?.signals;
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
