import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import type { UsageStatus } from "@/lib/usage-status";

const fmtDay = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

// Shown from 80% (amber) and 95% (red) of this cycle's allowance. Minutes take priority over credits.
export function UsageWarningBanner({ status }: { status: UsageStatus }) {
  const isMinutes = status.minutes.level !== "ok";
  const item = isMinutes ? status.minutes : status.credits;
  if (item.level === "ok") return null;

  const critical = item.level === "critical";
  const noun = isMinutes ? "voice minutes" : "AI credits";
  const unit = isMinutes ? " min" : "";
  const pct = Math.floor(item.pct);
  const text = critical
    ? `You're almost out of ${noun}: ${item.used.toLocaleString()} of ${item.limit.toLocaleString()}${unit} used. ${isMinutes ? "Your agent stops taking calls" : "Automations pause"} when they run out. Resets ${fmtDay(status.resetsAt)}.`
    : `You've used ${pct}% of your ${noun} this cycle (${item.used.toLocaleString()} of ${item.limit.toLocaleString()}${unit}). Resets ${fmtDay(status.resetsAt)}.`;

  const tone = critical
    ? "bg-red-500/10 border-red-500/20 text-red-700 dark:text-red-300"
    : "bg-amber-500/10 border-amber-500/20 text-amber-700 dark:text-amber-300";
  return (
    <div className={`${tone} border-b px-5 md:px-8 py-2.5 flex items-center justify-center gap-2 text-center`}>
      <AlertTriangle size={14} className="shrink-0" />
      <p className="text-[13px]">
        {text}{" "}
        <Link href="/billing" className="font-semibold underline underline-offset-2 hover:opacity-80">Upgrade plan</Link>
      </p>
    </div>
  );
}
