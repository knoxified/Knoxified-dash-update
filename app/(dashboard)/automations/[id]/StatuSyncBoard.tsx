"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { getStatusData, saveStatusSettings, addJob, importJobs, setJobStatus, removeJob } from "@/lib/actions/statusync-actions";
import { STATUS_LABEL, type JobStatus } from "@/lib/statusync";
import { card, input, btnPrimary, lbl } from "@/components/automation-ui";

type Data = Awaited<ReturnType<typeof getStatusData>>;
const CHIP: Record<string, string> = { scheduled: "bg-slate-500/15 text-slate-500", dispatched: "bg-blue-500/15 text-blue-500", arriving: "bg-orange-500/15 text-orange-500", delivered: "bg-green-500/15 text-green-600", cancelled: "bg-red-500/10 text-red-400" };

export default function StatuSyncBoard() {
  const [d, setD] = useState<Data | null>(null);
  const [j, setJ] = useState({ ref: "", customer_name: "", phone: "", address: "" });
  const [paste, setPaste] = useState("");
  const [eta, setEta] = useState("30");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setD(await getStatusData()); } catch { toast.error("Could not load StatuSync."); }
  }, []);
  useEffect(() => { load(); }, [load]);

  if (!d) return <div className="animate-pulse bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-white/5 rounded-xl h-64 w-full" />;
  const ready = d.catalogReady && d.enabled && d.paid;

  async function run(fn: () => Promise<{ ok: boolean; error?: string; note?: string }>, ok: string, after?: () => void) {
    setBusy(true); const x = await fn(); setBusy(false);
    if (!x.ok) return toast.error(x.error || "Something went wrong.");
    toast.success(x.note || ok); after?.(); load();
  }
  const btn = "rounded border border-slate-300 dark:border-white/10 px-2 py-1 text-xs hover:bg-slate-100 dark:hover:bg-white/5 disabled:opacity-50";

  return (
    <div className="space-y-4">
      {!d.catalogReady && <div className={`${card} text-sm`}>StatuSync isn't available on your account yet.</div>}
      {d.catalogReady && !d.paid && <div className={`${card} text-sm`}>StatuSync is available on paid plans. <Link href="/billing" className="underline">See plans</Link>.</div>}
      {d.catalogReady && d.paid && !d.enabled && <div className={`${card} text-sm`}>StatuSync is off. It switches on with your system, or from the <Link href="/automations" className="underline">Automations</Link> page.</div>}
      {ready && <div className={`${card} space-y-2 text-sm text-slate-600 dark:text-slate-300`}>
        <p>StatuSync needs no setup. When a customer calls and asks "where is my technician?", your agent finds their booking by their phone number and tells them the scheduled day and time. It says plainly that it can't see live location, and it never guesses an arrival time.</p>
        <p>Optional: add a job below and mark it on the way, arriving or complete. The customer is then texted a live status link ({d.creditCost} credit per text), and callers hear that live status instead of the schedule.</p>
      </div>}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[["Scheduled", d.stats.scheduled], ["On the way", d.stats.onTheWay], ["Complete", d.stats.done], ["All jobs", d.stats.total]].map(([k, x]) => (
          <div key={String(k)} className={card}><p className="text-xs text-slate-500">{k}</p><p className="text-xl font-semibold">{x}</p></div>
        ))}
      </div>

      <div className={`${card} space-y-3`}>
        <h3 className="text-sm font-semibold">Add a job</h3>
        <div className="grid gap-3 sm:grid-cols-4">
          <input className={input} placeholder="Reference (order #, short name)" value={j.ref} onChange={(e) => setJ({ ...j, ref: e.target.value })} />
          <input className={input} placeholder="Customer name" value={j.customer_name} onChange={(e) => setJ({ ...j, customer_name: e.target.value })} />
          <input className={input} placeholder="Customer phone (+1…)" value={j.phone} onChange={(e) => setJ({ ...j, phone: e.target.value })} />
          <input className={input} placeholder="Address (optional)" value={j.address} onChange={(e) => setJ({ ...j, address: e.target.value })} />
        </div>
        <button className={btnPrimary} disabled={busy || !j.ref.trim()} onClick={() => run(() => addJob(j), "Job added.", () => setJ({ ref: "", customer_name: "", phone: "", address: "" }))}>Add job</button>
        <details className="text-sm"><summary className="cursor-pointer text-slate-500">Or paste many jobs</summary>
          <p className="my-2 text-xs text-slate-500">One per line: reference, name, phone, address.</p>
          <textarea className={`${input} min-h-[90px] font-mono text-xs`} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder="ORD-1042, Jane Doe, +15551234567, 12 Oak St" />
          <button className={`${btnPrimary} mt-2`} disabled={busy || !paste.trim()} onClick={() => run(() => importJobs(paste), "Added.", () => setPaste(""))}>Add jobs</button>
        </details>
      </div>

      <div className={card}>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">Jobs</h3>
          <label className="flex items-center gap-2 text-xs text-slate-500">ETA when marking on the way (minutes)<input className={`${input} !w-20 text-xs`} inputMode="numeric" value={eta} onChange={(e) => setEta(e.target.value)} /></label>
        </div>
        {d.jobs.length === 0 ? <p className="text-sm text-slate-500">No jobs yet.</p> : (
          <ul className="divide-y divide-slate-200 dark:divide-white/10 text-sm">
            {d.jobs.map((x: any) => (
              <li key={x.id} className="py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="min-w-0 truncate"><span className={`mr-2 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${CHIP[x.status]}`}>{STATUS_LABEL[x.status as JobStatus]}</span>
                    <span className="font-medium">{x.ref || "Job"}</span><span className="text-slate-500"> · {x.customer_name || "Customer"}{x.phone ? ` · ${x.phone}` : " · no phone"}{x.address ? ` · ${x.address}` : ""}{x.last_texted_at ? " · texted" : ""}</span></p>
                  <span className="flex flex-wrap items-center gap-1">
                    {x.status === "scheduled" && <button className={btn} disabled={busy} onClick={() => run(() => setJobStatus(x.id, "dispatched", Number(eta) || undefined), "Updated.")}>On the way</button>}
                    {(x.status === "scheduled" || x.status === "dispatched") && <button className={btn} disabled={busy} onClick={() => run(() => setJobStatus(x.id, "arriving"), "Updated.")}>Arriving</button>}
                    {(x.status === "dispatched" || x.status === "arriving") && <button className={btn} disabled={busy} onClick={() => run(() => setJobStatus(x.id, "delivered"), "Updated.")}>Complete</button>}
                    {x.status !== "delivered" && x.status !== "cancelled" && <button className={btn} disabled={busy} onClick={() => run(() => setJobStatus(x.id, "cancelled"), "Cancelled.")}>Cancel</button>}
                    <button className="text-xs text-red-500 underline" onClick={() => run(() => removeJob(x.id), "Removed.")}>Remove</button>
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className={`${card} space-y-2`}>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={d.notify} onChange={(e) => run(() => saveStatusSettings(e.target.checked), "Saved.")} /> Text the customer when a job is on the way, arriving or complete</label>
        <p className={`${lbl} !mb-0`}>Customers can reply STOP at any time and won't be texted again.</p>
      </div>
    </div>
  );
}
