"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { getEstimateData, saveEstimateSettings, addRule, removeRule, setEstimateStatus, addEstimateManual } from "@/lib/actions/estimate-actions";
import { EST_STATUSES, DEFAULT_DISCLAIMER, materialsToText, money } from "@/lib/estimate";
import { card, input, btnPrimary, lbl } from "@/components/automation-ui";

type Data = Awaited<ReturnType<typeof getEstimateData>>;
const cap = (s: string) => s[0].toUpperCase() + s.slice(1).replace("_", " ");
const blankRule = { job_type: "", pricing: "per_unit", unit_label: "sq ft", rate: "", minimum: "", spread_pct: "15", materials: "" };

export default function EstiMateBoard() {
  const [d, setD] = useState<Data | null>(null);
  const [f, setF] = useState({ text_customer: true, disclaimer: "", alert_phone: "", alert_sms: true, alert_email: true });
  const [r, setR] = useState(blankRule);
  const [m, setM] = useState({ name: "", phone: "", job_type: "", dimensions: "", materials: "" });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const x = await getEstimateData();
      setD(x);
      const s: any = x.settings;
      if (s) setF({ text_customer: s.text_customer !== false, disclaimer: s.disclaimer || "", alert_phone: s.alert_phone || "", alert_sms: s.alert_sms !== false, alert_email: s.alert_email !== false });
    } catch { toast.error("Could not load EstiMate."); }
  }, []);
  useEffect(() => { load(); }, [load]);

  if (!d) return <div className="animate-pulse bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-white/5 rounded-xl h-64 w-full" />;
  const ready = d.catalogReady && d.enabled && d.paid;

  async function run(fn: () => Promise<{ ok: boolean; error?: string }>, ok: string, after?: () => void) {
    setBusy(true); const x = await fn(); setBusy(false);
    if (!x.ok) return toast.error(x.error || "Something went wrong.");
    toast.success(ok); after?.(); load();
  }

  return (
    <div className="space-y-4">
      {!d.catalogReady && <div className={`${card} text-sm`}>EstiMate isn't available on your account yet.</div>}
      {d.catalogReady && !d.paid && <div className={`${card} text-sm`}>EstiMate is available on paid plans. <Link href="/billing" className="underline">See plans</Link>.</div>}
      {d.catalogReady && d.paid && !d.enabled && <div className={`${card} text-sm`}>EstiMate is off. It switches on with your system, or from the <Link href="/automations" className="underline">Automations</Link> page.</div>}
      {ready && <div className={`${card} text-sm text-slate-600 dark:text-slate-300`}>Set your prices once. When a caller asks what a job costs, your agent works out a range from <b>your</b> price list, texts them an estimate page and tells you. It never makes up a price: a job with no matching price gets "the team will quote it" and a note to you. Each priced estimate uses {d.creditCost} credit.</div>}
      {ready && d.rules.length === 0 && <div className={`${card} text-sm text-orange-600`}>You have no prices yet, so every caller will be told the team will quote. Add your first price below.</div>}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[["Prices set", d.stats.rules], ["Estimates", d.stats.total], ["Need a quote", d.stats.needQuote], ["Won", d.stats.won]].map(([k, x]) => (
          <div key={String(k)} className={card}><p className="text-xs text-slate-500">{k}</p><p className="text-xl font-semibold">{x}</p></div>
        ))}
      </div>

      <div className={`${card} space-y-3`}>
        <h3 className="text-sm font-semibold">Your price list</h3>
        <ul className="divide-y divide-slate-200 dark:divide-white/10 text-sm">
          {d.rules.map((x: any) => (
            <li key={x.id} className="flex items-center justify-between py-2">
              <span><b>{x.job_type}</b> <span className="text-slate-500">· {x.pricing === "flat" ? `flat ${x.rate}` : `${x.rate} per ${x.unit_label}`}{x.minimum > 0 ? ` · min ${x.minimum}` : ""} · ±{x.spread_pct}%{x.materials?.length ? ` · ${materialsToText(x.materials)}` : ""}</span></span>
              <button className="text-xs text-red-500 underline" onClick={() => run(() => removeRule(x.id), "Removed.")}>Remove</button>
            </li>
          ))}
        </ul>
        <div className="grid gap-3 sm:grid-cols-3">
          <div><label className={lbl}>Job type</label><input className={input} value={r.job_type} onChange={(e) => setR({ ...r, job_type: e.target.value })} placeholder="Roof replacement" /></div>
          <div><label className={lbl}>Priced</label><select className={input} value={r.pricing} onChange={(e) => setR({ ...r, pricing: e.target.value })}><option value="per_unit">Per unit (sq ft, hour…)</option><option value="flat">Flat price</option></select></div>
          {r.pricing === "per_unit" && <div><label className={lbl}>Unit</label><input className={input} value={r.unit_label} onChange={(e) => setR({ ...r, unit_label: e.target.value })} placeholder="sq ft" /></div>}
          <div><label className={lbl}>{r.pricing === "flat" ? "Price" : "Price per unit"}</label><input className={input} inputMode="decimal" value={r.rate} onChange={(e) => setR({ ...r, rate: e.target.value })} placeholder="6.50" /></div>
          <div><label className={lbl}>Minimum charge</label><input className={input} inputMode="decimal" value={r.minimum} onChange={(e) => setR({ ...r, minimum: e.target.value })} placeholder="0" /></div>
          <div><label className={lbl}>Range spread ± %</label><input className={input} inputMode="decimal" value={r.spread_pct} onChange={(e) => setR({ ...r, spread_pct: e.target.value })} /></div>
        </div>
        <div><label className={lbl}>Materials that change the price (optional), like premium=1.3, basic=0.9</label><input className={input} value={r.materials} onChange={(e) => setR({ ...r, materials: e.target.value })} /></div>
        <button className={btnPrimary} disabled={busy} onClick={() => run(() => addRule(r), "Price added.", () => setR(blankRule))}>Add price</button>
      </div>

      <div className={`${card} space-y-3`}>
        <h3 className="text-sm font-semibold">How it behaves</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label className={lbl}>Alert phone (blank uses your business phone)</label><input className={input} value={f.alert_phone} onChange={(e) => setF({ ...f, alert_phone: e.target.value })} placeholder="+1…" /></div>
          <div className="space-y-2 text-sm sm:pt-5">
            <label className="flex items-center gap-2"><input type="checkbox" checked={f.text_customer} onChange={(e) => setF({ ...f, text_customer: e.target.checked })} /> Text the customer their estimate</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={f.alert_sms} onChange={(e) => setF({ ...f, alert_sms: e.target.checked })} /> Text me when a quote is needed</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={f.alert_email} onChange={(e) => setF({ ...f, alert_email: e.target.checked })} /> Email me every estimate</label>
          </div>
        </div>
        <div><label className={lbl}>Note shown on the estimate page</label><textarea className={`${input} min-h-[60px]`} value={f.disclaimer} onChange={(e) => setF({ ...f, disclaimer: e.target.value })} placeholder={DEFAULT_DISCLAIMER} /></div>
        <button className={btnPrimary} disabled={busy} onClick={() => run(() => saveEstimateSettings(f), "Saved.")}>Save</button>
      </div>

      {ready && (
        <div className={`${card} space-y-3`}>
          <h3 className="text-sm font-semibold">Try it</h3>
          <div className="grid gap-3 sm:grid-cols-5">
            <input className={input} placeholder="Customer name" value={m.name} onChange={(e) => setM({ ...m, name: e.target.value })} />
            <input className={input} placeholder="Phone (gets the text)" value={m.phone} onChange={(e) => setM({ ...m, phone: e.target.value })} />
            <input className={input} placeholder="Job type" value={m.job_type} onChange={(e) => setM({ ...m, job_type: e.target.value })} />
            <input className={input} placeholder="Size" inputMode="decimal" value={m.dimensions} onChange={(e) => setM({ ...m, dimensions: e.target.value })} />
            <input className={input} placeholder="Materials" value={m.materials} onChange={(e) => setM({ ...m, materials: e.target.value })} />
          </div>
          <button className={btnPrimary} disabled={busy || m.job_type.trim().length < 3} onClick={() => run(() => addEstimateManual(m), "Estimate created.", () => setM({ name: "", phone: "", job_type: "", dimensions: "", materials: "" }))}>Create estimate</button>
        </div>
      )}

      <div className={card}>
        <h3 className="mb-1 text-sm font-semibold">Recent estimates</h3>
        {d.estimates.length === 0 ? <p className="text-sm text-slate-500">No estimates yet.</p> : (
          <ul className="divide-y divide-slate-200 dark:divide-white/10 text-sm">
            {d.estimates.map((e: any) => (
              <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <p className="min-w-0 truncate"><span className="font-medium">{e.job_type}</span>
                  <span className="text-slate-500"> · {e.low != null ? `${money(e.low, e.currency)} to ${money(e.high, e.currency)}` : "needs a quote"} · {e.name || "Caller"}{e.phone ? ` · ${e.phone}` : ""}{e.texted_at ? " · texted" : ""} · {new Date(e.created_at).toLocaleDateString()}</span></p>
                <select className={`${input} !w-auto text-xs`} value={e.status} onChange={(ev) => run(() => setEstimateStatus(e.id, ev.target.value), "Updated.")}>{EST_STATUSES.map((s) => <option key={s} value={s}>{cap(s)}</option>)}</select>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
