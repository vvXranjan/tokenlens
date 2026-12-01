export interface DayUsage {
  day: string; // YYYY-MM-DD (UTC)
  requests: number;
  inputTokens: number;
  cachedInputTokens: number;
  cost: number;
}

/** One entry per UTC day ending today, with zeros for days without traffic. */
export function fillDays(rows: DayUsage[], days: number, today: Date = new Date()): DayUsage[] {
  const byDay = new Map(rows.map((r) => [r.day, r]));
  const end = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  return Array.from({ length: days }, (_, i) => {
    const day = new Date(end - (days - 1 - i) * 86_400_000).toISOString().slice(0, 10);
    return byDay.get(day) ?? { day, requests: 0, inputTokens: 0, cachedInputTokens: 0, cost: 0 };
  });
}

/** A round axis maximum at or above the data maximum (1, 2, 2.5 or 5 x 10^n). */
export function niceMax(value: number): number {
  if (value <= 0) return 1;
  const exp = 10 ** Math.floor(Math.log10(value));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * exp >= value) return m * exp;
  return 10 * exp;
}
