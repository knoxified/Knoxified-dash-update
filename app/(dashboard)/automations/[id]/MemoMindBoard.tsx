"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { getMemoMindData, saveInsightSettings } from "@/lib/actions/insight-actions";
import { card } from "@/components/automation-ui";

type Data = Awaited<ReturnType<typeof getMemoMindData>>;

export default function MemoMindBoard() {
  const [d, setD] = useState<Data | null>(null);
  const load = useCallback(async () => { try { setD(await getMemoMindData()); } catch { toast.error("Could not load MemoMind."); } }, []);
  useEffect(() => { load(); }, [load]);
  if (!d) return <div className="animate-pulse bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-white/5 rounded-xl h-64 w-full" />;
  const ready = d.catalogReady && d.enabled && d.paid;
  const email = (d.settings as any)?.email_memos !== false;
  return (
    <div className="space-y-4">
      {!d.catalogReady && <div className={`${card} text-sm`}>MemoMind isn't available on your account yet.</div>}
      {d.catalogReady && !d.paid && <div className={`${card} text-sm`}>MemoMind is available on paid plans. <Link href="/billing" className="underline">See plans</Link>.</div>}
      {d.catalogReady && d.paid && !d.enabled && <div className={`${card} text-sm`}>MemoMind is off. It switches on with your system, or from the <Link href="/automations" className="underline">Automations</Link> page.</div>}
      {ready && <div className={`${card} text-sm text-slate-600 dark:text-slate-300`}>MemoMind needs no setup. Within a minute of a call ending (and an hourly sweep for anything missed), it turns calls of 45 seconds or longer into a short memo: what the caller wanted, what was agreed and what is left to do. Memos are listed here and emailed to you. Recruiters get candidate-style notes. Each memo uses {d.creditCost} credit; empty or spam calls are free.</div>}
      <label className={`${card} flex items-center gap-2 text-sm`}><input type="checkbox" checked={email} onChange={async (e) => { const r = await saveInsightSettings({ email_memos: e.target.checked, email_tasks: (d.settings as any)?.email_tasks !== false }); r.ok ? load() : toast.error(r.error); }} /> Email me my call memos</label>
      <div className={card}>
        <h3 className="mb-1 text-sm font-semibold">Recent memos</h3>
        {d.memos.length === 0 ? <p className="text-sm text-slate-500">No memos yet. They appear shortly after a call ends.</p> : (
          <ul className="divide-y divide-slate-200 dark:divide-white/10 text-sm">
            {d.memos.map((m: any) => (
              <li key={m.id} className="py-3">
                <p className="text-xs text-slate-500">{new Date(m.created_at).toLocaleString()} · {m.caller_number || "unknown caller"} · {m.sentiment}{m.urgency === "high" ? " · urgent" : ""}</p>
                <p className="mt-1">{m.summary}</p>
                {m.decisions?.length > 0 && <p className="mt-1 text-slate-600 dark:text-slate-300"><b>Decisions:</b> {m.decisions.join("; ")}</p>}
                {m.actions?.length > 0 && <p className="mt-1 text-slate-600 dark:text-slate-300"><b>To do:</b> {m.actions.map((a: any) => a.task).join("; ")}</p>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
