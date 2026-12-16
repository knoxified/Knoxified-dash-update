// Shared 80% / 95% thresholds. Must match check_usage_alerts() in the database
// (supabase/migrations/20261216000000_usage_alerts.sql) so the banner, colours and emails agree.
export type UsageLevel = "ok" | "warn" | "critical";

export function usageLevel(used: number, limit: number | null | undefined): { pct: number; level: UsageLevel } {
  if (!limit || limit <= 0) return { pct: 0, level: "ok" }; // 0 / empty = unlimited
  const pct = (used / limit) * 100;
  return { pct, level: used * 100 >= limit * 95 ? "critical" : used * 100 >= limit * 80 ? "warn" : "ok" };
}
