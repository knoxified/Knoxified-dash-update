"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { getMaintainData, saveMaintainSettings, addVendor, removeVendor, setRequestStatus, addRequestManual } from "@/lib/actions/maintainbot-actions";
import { TRADES, REQ_STATUSES } from "@/lib/maintainbot";
import { card, input, btnPrimary, lbl } from "@/components/automation-ui";

type Data = Awaited<ReturnType<typeof getMaintainData>>;
const URG: Record<string, string> = { emergency: "bg-red-500/15 text-red-500", high: "bg-orange-500/15 text-orange-500", normal: "bg-slate-500/15 text-slate-500", low: "bg-slate-500/10 text-slate-400" };
const cap = (s: string) => s[0].toUpperCase() + s.slice(1).replace("_", " ");

export default function MaintainBotBoard() {
  const [d, setD] = useState<Data | null>(null);
  const [f, setF] = useState({ alert_phone: "", alert_sms: true, alert_email: true, auto_dispatch: true, notify_tenant: true });
  const [saving, setSaving] = useState(false);
  const [v, setV] = useState({ name: "", trade: "plumbing", phone: "" });
  const [m, setM] = useState({ property: "", name: "", phone: "", issue: "" });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const x = await getMaintainData();
      setD(x);
      const s: any = x.settings;
      if (s) setF({ alert_phone: s.alert_phone || "", alert_sms: s.alert_sms !== false, alert_email: s.alert_email !== false, auto_dispatch: s.auto_dispatch !== false, notify_tenant: s.notify_tenant !== false });
    } catch { toast.error("Could not load MaintainBot."); }
  }, []);
  useEffect(() => { load(); }, [load]);

  if (!d) return <div className="animate-pulse bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-white/5 rounded-xl h-64 w-full" />;
  const ready = d.catalogReady && d.enabled && d.paid;
  const vendorName = (id: string | null) => d.vendors.find((x: any) => x.id === id)?.name;

  async function run<T extends { ok: boolean; error?: string }>(fn: () => Promise<T>, ok: string, after?: () => void) {
    setBusy(true); const r = await fn(); setBusy(false);
    if (!r.ok) return toast.error((r as any).error || "Something went wrong.");
    toast.success(ok); after?.(); load();
  }

  const row = (r: any) => (
    <li key={r.id} className="py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 truncate">
          <span className={`mr-2 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${URG[r.urgency]}`}>{r.urgency}</span>
          <span className="font-medium">{r.property || "Address not given"}</span>
          <span className="text-slate-500"> · {r.tenant_name || "Tenant"}{r.phone ? ` · ${r.phone}` : ""} · {r.trade}</span>
        </p>
        <select className={`${input} !w-auto text-xs`} value={r.status} onChange={(e) => run(() => setRequestStatus(r.id, e.target.value), "Updated.")}>
          {REQ_STATUSES.map((s) => <option key={s} value={s}>{cap(s)}</option>)}
        </select>
      </div>
      <p className="mt-1 text-slate-600 dark:text-slate-300">{r.issue}</p>
      <p className="mt-1 text-xs text-slate-500">
        {new Date(r.created_at).toLocaleString()} · {r.source === "voice" ? "from a call" : "added by hand"}
        {r.vendor_id ? ` · sent to ${vendorName(r.vendor_id) || "vendor"}` : ""}
        {r.access_ok === true ? " · entry OK" : r.access_ok === false ? " · do not enter without contact" : ""}
      </p>
    </li>
  );

  return (
    <div className="space-y-4">
      {!d.catalogReady && <div className={`${card} text-sm`}>MaintainBot isn't available on your account yet.</div>}
      {d.catalogReady && !d.paid && <div className={`${card} text-sm`}>MaintainBot is available on paid plans. <Link href="/billing" className="underline">See plans</Link>.</div>}
      {d.catalogReady && d.paid && !d.enabled && <div className={`${card} text-sm`}>MaintainBot is off. It switches on with your Property system, or from the <Link href="/automations" className="underline">Automations</Link> page.</div>}
      {ready && <div className={`${card} text-sm text-slate-600 dark:text-slate-300`}>MaintainBot runs on its own. When a tenant calls about a repair, your agent logs it, works out how urgent it is, texts the right vendor from your list and tells you. Tenants get a confirmation text. Each request uses {d.creditCost} credit.</div>}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[["Open requests", d.stats.open], ["Emergencies", d.stats.emergencies], ["Not yet sent to a vendor", d.stats.unassigned], ["All time", d.stats.total]].map(([k, x]) => (
          <div key={String(k)} className={card}><p className="text-xs text-slate-500">{k}</p><p className="text-xl font-semibold">{x}</p></div>
        ))}
      </div>

      {d.open.length > 0 && <div className={card}><h3 className="mb-1 text-sm font-semibold">Open requests</h3><ul className="divide-y divide-slate-200 dark:divide-white/10 text-sm">{d.open.map(row)}</ul></div>}

      <div className={`${card} space-y-3`}>
        <h3 className="text-sm font-semibold">Your vendors</h3>
        {d.vendors.length === 0 && <p className="text-sm text-slate-500">No vendors yet. Add one per trade and MaintainBot will text them automatically. Without vendors it only alerts you.</p>}
        <ul className="divide-y divide-slate-200 dark:divide-white/10 text-sm">
          {d.vendors.map((x: any) => (
            <li key={x.id} className="flex items-center justify-between py-2"><span>{x.name} <span className="text-slate-500">· {x.trade} · {x.phone}</span></span>
              <button className="text-xs text-red-500 underline" onClick={() => run(() => removeVendor(x.id), "Removed.")}>Remove</button></li>
          ))}
        </ul>
        <div className="grid gap-3 sm:grid-cols-4">
          <input className={input} placeholder="Vendor name" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />
          <select className={input} value={v.trade} onChange={(e) => setV({ ...v, trade: e.target.value })}>{TRADES.map((t) => <option key={t}>{t}</option>)}</select>
          <input className={input} placeholder="Phone (+1…)" value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} />
          <button className={btnPrimary} disabled={busy} onClick={() => run(() => addVendor(v), "Vendor added.", () => setV({ name: "", trade: v.trade, phone: "" }))}>Add vendor</button>
        </div>
      </div>

      <div className={`${card} space-y-3`}>
        <h3 className="text-sm font-semibold">How it behaves</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label className={lbl}>Alert phone (blank uses your business phone)</label><input className={input} value={f.alert_phone} onChange={(e) => setF({ ...f, alert_phone: e.target.value })} placeholder="+1…" /></div>
          <div className="space-y-2 text-sm">
            <label className="flex items-center gap-2"><input type="checkbox" checked={f.auto_dispatch} onChange={(e) => setF({ ...f, auto_dispatch: e.target.checked })} /> Text the matching vendor automatically</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={f.notify_tenant} onChange={(e) => setF({ ...f, notify_tenant: e.target.checked })} /> Send the tenant a confirmation text</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={f.alert_sms} onChange={(e) => setF({ ...f, alert_sms: e.target.checked })} /> Text me urgent requests</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={f.alert_email} onChange={(e) => setF({ ...f, alert_email: e.target.checked })} /> Email me every request</label>
          </div>
        </div>
        <button className={btnPrimary} disabled={saving} onClick={async () => { setSaving(true); const r = await saveMaintainSettings(f); setSaving(false); r.ok ? (toast.success("Saved."), load()) : toast.error(r.error); }}>{saving ? "Saving…" : "Save"}</button>
      </div>

      {ready && (
        <div className={`${card} space-y-3`}>
          <h3 className="text-sm font-semibold">Log a request by hand</h3>
          <div className="grid gap-3 sm:grid-cols-3">
            <input className={input} placeholder="Address and unit" value={m.property} onChange={(e) => setM({ ...m, property: e.target.value })} />
            <input className={input} placeholder="Tenant name" value={m.name} onChange={(e) => setM({ ...m, name: e.target.value })} />
            <input className={input} placeholder="Tenant phone" value={m.phone} onChange={(e) => setM({ ...m, phone: e.target.value })} />
          </div>
          <textarea className={`${input} min-h-[70px]`} placeholder="What is wrong?" value={m.issue} onChange={(e) => setM({ ...m, issue: e.target.value })} />
          <button className={btnPrimary} disabled={busy || m.issue.trim().length < 6} onClick={() => run(() => addRequestManual(m), "Request logged.", () => setM({ property: "", name: "", phone: "", issue: "" }))}>Log request</button>
        </div>
      )}

      <div className={card}><h3 className="mb-1 text-sm font-semibold">Recent requests</h3>
        {d.recent.length === 0 ? <p className="text-sm text-slate-500">No requests yet.</p> : <ul className="divide-y divide-slate-200 dark:divide-white/10 text-sm">{d.recent.map(row)}</ul>}</div>
    </div>
  );
}
