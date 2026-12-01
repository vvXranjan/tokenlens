/** Start of the current budget period in UTC. null = no period (all time). */
export function periodStart(period: "total" | "daily" | "monthly", now: Date): Date | null {
  if (period === "total") return null;
  if (period === "daily") return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}
