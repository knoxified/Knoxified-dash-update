// Shared (client + server). A paid plan with a billing period that ran out gets a grace period, then
// the account moves to Trial Package. Accounts with no billing_period_end (set by hand) never expire.
export const GRACE_DAYS = 5;
export const TRIAL_PLAN_NAME = "Trial Package";

export type PlanState =
  | { state: "active" }
  | { state: "grace"; endedOn: Date; graceEndsOn: Date }
  | { state: "expired"; endedOn: Date | null; expiredOn: Date | null };

export function planState(periodEnd: string | null | undefined, expiredAt: string | null | undefined, now = new Date()): PlanState {
  if (expiredAt) return { state: "expired", endedOn: periodEnd ? new Date(periodEnd) : null, expiredOn: new Date(expiredAt) };
  if (!periodEnd) return { state: "active" };
  const end = new Date(periodEnd);
  if (end.getTime() > now.getTime()) return { state: "active" };
  const graceEnds = new Date(end.getTime() + GRACE_DAYS * 86400000);
  if (now.getTime() < graceEnds.getTime()) return { state: "grace", endedOn: end, graceEndsOn: graceEnds };
  return { state: "expired", endedOn: end, expiredOn: null }; // the daily job hasn't moved the account yet
}

export const fmtDate = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
