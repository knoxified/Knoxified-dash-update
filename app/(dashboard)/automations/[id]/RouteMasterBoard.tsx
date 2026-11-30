"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { getRouteMasterData, saveRouteMasterStart, planRouteManual } from "@/lib/actions/routemaster-actions";
import { PRIORITIES, MAX_STOPS, fmtDuration, fmtDistance } from "@/lib/routemaster";
import { card, input, btnPrimary, btnGhost, lbl } from "@/components/automation-ui";

type Data = Awaited<ReturnType<typeof getRouteMasterData>>;

export default function RouteMasterBoard() {
  const [data, setData] = useState<Data | null>(null);
  const [start, setStart] = useState("");
  const [saving, setSaving] = useState(false);
  const [from, setFrom] = useState("");
  const [stops, setStops] = useState("");
  const [back, setBack] = useState(false);
  const [priority, setPriority] = useState<string>("Standard");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<any>(null);

  const load = useCallback(async () => {
    try {
      const d = await getRouteMasterData();
      setData(d); setStart(d.startAddress);
    } catch { toast.error("Could not load RouteMaster."); }
  }, []);
  useEffect(() => { load(); }, [load]);

  if (!data) return <div className="animate-pulse bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-white/5 rounded-xl h-64 w-full" />;

  const ready = data.catalogReady && data.enabled && data.paid;

  async function saveStart() {
    setSaving(true);
    const r = await saveRouteMasterStart(start);
    setSaving(false);
    if (!r.ok) return toast.error(r.error);
    toast.success(start.trim() ? "Base address saved." : "Base address cleared.");
    load();
  }

  async function plan() {
    setBusy(true); setResult(null);
    const r = await planRouteManual({ start_address: from, stops, return_to_start: back, priority });
    setBusy(false);
    if (!r.ok) {
      toast.error(r.failed?.length ? `${r.message} ${r.failed.join("; ")}` : r.message);
      return;
    }
    setResult(r); load();
  }

  return (
    <div className="space-y-4">
      {!data.catalogReady && <div className={`${card} text-sm`}>RouteMaster isn't available on your account yet.</div>}
      {data.catalogReady && !data.paid && <div className={`${card} text-sm`}>RouteMaster is available on paid plans. <Link href="/billing" className="underline">See plans</Link>.</div>}
      {data.catalogReady && data.paid && !data.enabled && (
        <div className={`${card} text-sm`}>RouteMaster is off. Turn it on from the <Link href="/automations" className="underline">Automations</Link> page and your voice agent can plan routes during calls.</div>
      )}
      {ready && (
        <div className={`${card} text-sm text-slate-600 dark:text-slate-300`}>
          Your voice agent asks the caller for the starting point and the stops, then plans the best driving order. Each route uses {data.creditCost} credit. Times are typical driving times without live traffic.
        </div>
      )}

      <div className={card}>
        <label className={lbl}>Base address (used when a caller doesn't give a starting point)</label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input className={input} value={start} onChange={(e) => setStart(e.target.value)} placeholder="e.g. 120 Market St, Austin, TX" maxLength={200} />
          <button className={btnPrimary} onClick={saveStart} disabled={saving}>{saving ? "Saving…" : "Save"}</button>
        </div>
        {data.startDisplay && <p className="mt-2 text-xs text-slate-500">Found: {data.startDisplay}</p>}
      </div>

      {ready && (
        <div className={`${card} space-y-3`}>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Plan a route</h3>
          <div>
            <label className={lbl}>Start (leave empty to use your base address)</label>
            <input className={input} value={from} onChange={(e) => setFrom(e.target.value)} maxLength={200} />
          </div>
          <div>
            <label className={lbl}>Stops, one per line (up to {MAX_STOPS})</label>
            <textarea className={`${input} min-h-[120px]`} value={stops} onChange={(e) => setStops(e.target.value)} placeholder={"14 Oak Ave, Austin\n900 Congress Ave, Austin"} />
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
              <input type="checkbox" checked={back} onChange={(e) => setBack(e.target.checked)} /> Return to start
            </label>
            <select className={`${input} !w-auto`} value={priority} onChange={(e) => setPriority(e.target.value)}>
              {PRIORITIES.map((p) => <option key={p}>{p}</option>)}
            </select>
            <button className={btnPrimary} onClick={plan} disabled={busy || !stops.trim()}>{busy ? "Planning…" : "Plan route"}</button>
          </div>

          {result && (
            <div className="rounded-xl border border-slate-200 dark:border-white/10 p-3 text-sm space-y-2">
              <ol className="list-decimal pl-5 space-y-1">
                {result.stops.map((s: any, i: number) => (
                  <li key={i}><span className="font-medium">{s.label}</span> <span className="text-slate-500">· {fmtDuration(s.leg_duration_s)}</span></li>
                ))}
              </ol>
              <p className="text-slate-500">Total {fmtDuration(result.total_duration_s)} · {fmtDistance(result.total_distance_m)}</p>
              {result.warnings.map((w: string, i: number) => <p key={i} className="text-amber-600">{w}</p>)}
              <div className="flex gap-2">
                <a className={btnGhost} href={result.link} target="_blank" rel="noreferrer">Open route page</a>
                <button className={btnGhost} onClick={() => { navigator.clipboard.writeText(result.link); toast.success("Link copied."); }}>Copy link</button>
              </div>
            </div>
          )}
        </div>
      )}

      <div className={card}>
        <h3 className="mb-2 text-sm font-semibold text-slate-900 dark:text-white">Recent routes</h3>
        {data.routes.length === 0 ? <p className="text-sm text-slate-500">No routes yet.</p> : (
          <ul className="divide-y divide-slate-200 dark:divide-white/10">
            {data.routes.map((r: any) => (
              <li key={r.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <div className="min-w-0">
                  <p className="truncate">{(r.stops as any[]).length} stops · {fmtDuration(r.total_duration_s)} · {r.source === "voice" ? "Voice call" : "Dashboard"}</p>
                  <p className="text-xs text-slate-500">{new Date(r.created_at).toLocaleString()}</p>
                </div>
                <a className="shrink-0 underline" href={`${data.appUrl}/trip/${r.public_token}`} target="_blank" rel="noreferrer">Open</a>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
