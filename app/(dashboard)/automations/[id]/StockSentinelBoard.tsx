"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { getStockData, connectStockSheet, disconnectStockSheet, saveStockSettings, importStockText } from "@/lib/actions/stocksentinel-actions";
import { card, input, btnPrimary, lbl } from "@/components/automation-ui";

type Data = Awaited<ReturnType<typeof getStockData>>;
const CHIP: Record<string, string> = { out: "bg-red-500/15 text-red-500", low: "bg-orange-500/15 text-orange-500", ok: "bg-green-500/15 text-green-600" };

export default function StockSentinelBoard() {
  const [d, setD] = useState<Data | null>(null);
  const [sheet, setSheet] = useState("");
  const [paste, setPaste] = useState("");
  const [f, setF] = useState({ alert_phone: "", alert_sms: true, alert_email: true });
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      const x = await getStockData(); setD(x);
      const s: any = x.settings;
      if (s?.sheet_url) setSheet(s.sheet_url);
      if (s) setF({ alert_phone: s.alert_phone || "", alert_sms: s.alert_sms !== false, alert_email: s.alert_email !== false });
    } catch { toast.error("Could not load StockSentinel."); }
  }, []);
  useEffect(() => { load(); }, [load]);
  if (!d) return <div className="animate-pulse bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-white/5 rounded-xl h-64 w-full" />;
  const ready = d.catalogReady && d.enabled && d.paid;
  async function run(fn: () => Promise<{ ok: boolean; error?: string; note?: string }>, ok: string, after?: () => void) {
    setBusy(true); const x = await fn(); setBusy(false);
    if (!x.ok) return toast.error(x.error || "Something went wrong.");
    toast.success(x.note || ok); after?.(); load();
  }
  return (
    <div className="space-y-4">
      {!d.catalogReady && <div className={`${card} text-sm`}>StockSentinel isn't available on your account yet.</div>}
      {d.catalogReady && !d.paid && <div className={`${card} text-sm`}>StockSentinel is available on paid plans. <Link href="/billing" className="underline">See plans</Link>.</div>}
      {d.catalogReady && d.paid && !d.enabled && <div className={`${card} text-sm`}>StockSentinel is off. It switches on with your system, or from the <Link href="/automations" className="underline">Automations</Link> page.</div>}
      {ready && <div className={`${card} text-sm text-slate-600 dark:text-slate-300`}>Keep your stock in a spreadsheet (item, quantity, reorder level) and either connect a shared Google Sheet link once, or paste a CSV export from any spreadsheet or stock system. A connected sheet is re-read every hour; alerts you once when an item runs low or out, and when a caller asks "do you have X in stock?" your agent answers from the sheet without giving exact counts. Each alert uses {d.creditCost} credit.</div>}
      <div className={`${card} space-y-3`}>
        <h3 className="text-sm font-semibold">Connect your stock sheet</h3>
        <p className="text-xs text-slate-500">Columns: item (or product, sku), quantity (or on hand), and reorder level (or minimum). Share the sheet as "Anyone with the link can view" and paste the link.</p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input className={input} value={sheet} onChange={(e) => setSheet(e.target.value)} placeholder="https://docs.google.com/spreadsheets/d/…" />
          <button className={btnPrimary} disabled={busy || !sheet.trim()} onClick={() => run(() => connectStockSheet(sheet), "Connected.")}>{d.settings?.sheet_url ? "Sync now" : "Connect"}</button>
          {d.settings?.sheet_url && <button className="text-xs text-red-500 underline" onClick={() => run(() => disconnectStockSheet(), "Disconnected.", () => setSheet(""))}>Disconnect</button>}
        </div>
        {d.settings?.sheet_url && <p className="text-xs text-slate-500">{d.settings.sheet_error ? <span className="text-red-500">{d.settings.sheet_error}</span> : d.settings.sheet_synced_at ? `Last read ${new Date(d.settings.sheet_synced_at).toLocaleString()}.` : "Waiting for the first read."}</p>}
      </div>
      <div className={`${card} space-y-3`}>
        <h3 className="text-sm font-semibold">Or paste a CSV export</h3>
        <p className="text-xs text-slate-500">Works with any spreadsheet or stock system that can export CSV. Paste it again whenever your numbers change. Columns: item, quantity, reorder level.</p>
        <textarea className={`${input} min-h-[90px] font-mono text-xs`} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={"Item,Quantity,Reorder level\nBlue widget,12,5"} />
        <button className={btnPrimary} disabled={busy || !paste.trim()} onClick={() => run(() => importStockText(paste), "Saved.", () => setPaste(""))}>Save stock</button>
      </div>
      <div className="grid grid-cols-3 gap-3">
        {[["Items tracked", d.stats.total], ["Running low", d.stats.low], ["Out of stock", d.stats.out]].map(([k, x]) => (
          <div key={String(k)} className={card}><p className="text-xs text-slate-500">{k}</p><p className="text-xl font-semibold">{x}</p></div>
        ))}
      </div>
      <div className={card}>
        <h3 className="mb-1 text-sm font-semibold">Items</h3>
        {d.items.length === 0 ? <p className="text-sm text-slate-500">Connect a sheet to see your items here.</p> : (
          <ul className="divide-y divide-slate-200 dark:divide-white/10 text-sm">
            {d.items.slice(0, 100).map((i: any) => (
              <li key={i.id} className="flex items-center justify-between py-2"><span>{i.item} <span className="text-slate-500">· {i.quantity}{i.reorder_at > 0 ? ` (reorder at ${i.reorder_at})` : ""}</span></span>
                <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${CHIP[i.status]}`}>{i.status === "ok" ? "In stock" : i.status === "low" ? "Low" : "Out"}</span></li>
            ))}
          </ul>
        )}
      </div>
      <div className={`${card} space-y-3`}>
        <h3 className="text-sm font-semibold">Alerts (optional)</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label className={lbl}>Alert phone (blank uses your business phone)</label><input className={input} value={f.alert_phone} onChange={(e) => setF({ ...f, alert_phone: e.target.value })} placeholder="+1…" /></div>
          <div className="space-y-2 text-sm sm:pt-5">
            <label className="flex items-center gap-2"><input type="checkbox" checked={f.alert_sms} onChange={(e) => setF({ ...f, alert_sms: e.target.checked })} /> Text me stock alerts</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={f.alert_email} onChange={(e) => setF({ ...f, alert_email: e.target.checked })} /> Email me stock alerts</label>
          </div>
        </div>
        <button className={btnPrimary} disabled={busy} onClick={() => run(() => saveStockSettings(f), "Saved.")}>Save</button>
      </div>
    </div>
  );
}
