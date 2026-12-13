"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Info } from "lucide-react";
import { getAutomationSetup } from "@/lib/actions/readiness-actions";
import type { ReqInfo } from "@/lib/readiness-info";

// Shown above an automation's board: what it still needs before it works, and what would make it better.
export default function SetupBanner({ automationId }: { automationId: string }) {
  const [d, setD] = useState<{ missing: ReqInfo[]; tips: ReqInfo[] } | null>(null);
  useEffect(() => { getAutomationSetup(automationId).then(setD).catch(() => {}); }, [automationId]);
  if (!d || (!d.missing.length && !d.tips.length)) return null;
  return (
    <div className="space-y-2">
      {d.missing.length > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          <p className="mb-1 flex items-center gap-2 font-semibold"><AlertTriangle size={16} /> Needs setup before it can go live</p>
          <ul className="space-y-1">
            {d.missing.map((m) => (
              <li key={m.key}>{m.label}. <span className="opacity-80">{m.why}</span> <Link href={m.href} className="font-medium underline">{m.fix}</Link></li>
            ))}
          </ul>
        </div>
      )}
      {d.tips.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700 dark:border-white/10 dark:bg-white/5 dark:text-slate-300">
          <p className="mb-1 flex items-center gap-2 font-semibold"><Info size={16} /> Works better with</p>
          <ul className="space-y-1">
            {d.tips.map((m) => (
              <li key={m.key}>{m.label}. <span className="opacity-80">{m.why}</span> <Link href={m.href} className="font-medium underline">{m.fix}</Link></li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
