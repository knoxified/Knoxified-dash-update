import { usageLevel } from "@/lib/usage-level";

const WARN = "bg-gradient-to-r from-amber-500 to-amber-300";
const CRIT = "bg-gradient-to-r from-red-600 to-red-400";

// Progress bar that turns amber at 80% and red at 95%, with tick marks at both thresholds.
export function UsageBar({ used, limit, baseClass }: { used: number; limit?: number | null; baseClass: string }) {
  const { pct, level } = usageLevel(used, limit);
  const limited = Boolean(limit && limit > 0);
  return (
    <div className="h-2.5 w-full bg-slate-100 dark:bg-[#020617] rounded-full overflow-hidden border border-slate-200 dark:border-white/5 relative">
      <div
        className={`absolute top-0 left-0 h-full rounded-full transition-all duration-1000 ease-out ${level === "critical" ? CRIT : level === "warn" ? WARN : baseClass}`}
        style={{ width: `${limited ? Math.min(pct, 100) : 0}%` }}
      />
      {limited && [80, 95].map((t) => (
        <div key={t} className="absolute top-0 h-full w-px bg-slate-500/50 dark:bg-white/30" style={{ left: `${t}%` }} />
      ))}
    </div>
  );
}

export function UsageNote({ used, limit, resetsAt, fallback }: { used: number; limit?: number | null; resetsAt?: string | null; fallback: string }) {
  const { pct, level } = usageLevel(used, limit);
  const day = resetsAt ? new Date(resetsAt).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : null;
  if (level === "critical") return <p className="text-xs text-red-600 dark:text-[#EF4444] font-medium">{Math.floor(pct)}% used. Almost out{day ? `, resets ${day}` : ""}.</p>;
  if (level === "warn") return <p className="text-xs text-amber-600 dark:text-amber-400 font-medium">{Math.floor(pct)}% used{day ? `, resets ${day}` : ""}.</p>;
  return <p className="text-xs text-slate-500 dark:text-[#888]">{fallback}</p>;
}
