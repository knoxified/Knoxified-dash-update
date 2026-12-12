"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { getTaskGenData, setTaskDone, addTask } from "@/lib/actions/insight-actions";
import { card, input, btnPrimary } from "@/components/automation-ui";

type Data = Awaited<ReturnType<typeof getTaskGenData>>;

export default function TaskGenBoard() {
  const [d, setD] = useState<Data | null>(null);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => { try { setD(await getTaskGenData()); } catch { toast.error("Could not load TaskGen."); } }, []);
  useEffect(() => { load(); }, [load]);
  if (!d) return <div className="animate-pulse bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-white/5 rounded-xl h-64 w-full" />;
  const ready = d.catalogReady && d.enabled && d.paid;
  const toggle = async (id: string, done: boolean) => { const r = await setTaskDone(id, done); r.ok ? load() : toast.error(r.error); };
  const li = (t: any, done: boolean) => (
    <li key={t.id} className="flex items-start gap-3 py-2">
      <input type="checkbox" className="mt-1" checked={done} onChange={(e) => toggle(t.id, e.target.checked)} />
      <span className={done ? "text-slate-400 line-through" : ""}>{t.title}<span className="text-xs text-slate-500">{t.assignee ? ` · ${t.assignee}` : ""}{t.due_text ? ` · due ${t.due_text}` : ""}{t.source === "call" ? " · from a call" : ""}</span></span>
    </li>
  );
  return (
    <div className="space-y-4">
      {!d.catalogReady && <div className={`${card} text-sm`}>TaskGen isn't available on your account yet.</div>}
      {d.catalogReady && !d.paid && <div className={`${card} text-sm`}>TaskGen is available on paid plans. <Link href="/billing" className="underline">See plans</Link>.</div>}
      {d.catalogReady && d.paid && !d.enabled && <div className={`${card} text-sm`}>TaskGen is off. It switches on with your system, or from the <Link href="/automations" className="underline">Automations</Link> page.</div>}
      {ready && <div className={`${card} text-sm text-slate-600 dark:text-slate-300`}>TaskGen needs no setup. When a caller asks for a follow-up (\"have Sarah send me the proposal\"), your agent adds the task during the call. Anything else your team still has to do from a call (call back, send a quote, confirm a time) is picked up afterwards and added to this list too. Tick tasks off as you finish them. Each call that produces tasks uses {d.creditCost} credit.</div>}
      <div className={`${card} flex gap-2`}>
        <input className={input} placeholder="Add a task by hand" value={title} onChange={(e) => setTitle(e.target.value)} />
        <button className={btnPrimary} disabled={busy || title.trim().length < 3} onClick={async () => { setBusy(true); const r = await addTask(title); setBusy(false); r.ok ? (setTitle(""), load()) : toast.error(r.error); }}>Add</button>
      </div>
      <div className={card}><h3 className="mb-1 text-sm font-semibold">To do ({d.open.length})</h3>
        {d.open.length === 0 ? <p className="text-sm text-slate-500">Nothing waiting.</p> : <ul className="divide-y divide-slate-200 dark:divide-white/10 text-sm">{d.open.map((t: any) => li(t, false))}</ul>}</div>
      {d.done.length > 0 && <div className={card}><h3 className="mb-1 text-sm font-semibold">Done recently</h3><ul className="divide-y divide-slate-200 dark:divide-white/10 text-sm">{d.done.map((t: any) => li(t, true))}</ul></div>}
    </div>
  );
}
