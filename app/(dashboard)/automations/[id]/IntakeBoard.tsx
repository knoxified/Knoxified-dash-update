"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { getIntakeData, saveIntakeSettings, setIntakeStatus, addIntakeManual } from "@/lib/actions/intake-actions";
import { INTAKES, type IntakeKey } from "@/lib/intake";
import { card, input, btnPrimary, lbl } from "@/components/automation-ui";

type Data = Awaited<ReturnType<typeof getIntakeData>>;
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

export default function IntakeBoard({ automation }: { automation: IntakeKey }) {
  const cfg = INTAKES[automation];
  const [d, setD] = useState<Data | null>(null);
  const [f, setF] = useState({ alert_phone: "", alert_sms: true, alert_email: true, extra: {} as Record<string, string> });
  const [m, setM] = useState({ name: "", phone: "", email: "", summary: "", fields: {} as Record<string, string> });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const x = await getIntakeData(automation);
      setD(x);
      const s: any = x.settings;
      if (s) setF({ alert_phone: s.alert_phone || "", alert_sms: s.alert_sms !== false, alert_email: s.alert_email !== false, extra: Object.fromEntries(Object.entries(s.extra || {}).map(([k, v]) => [k, String(v)])) });
    } catch { toast.error(`Could not load ${cfg.name}.`); }
  }, [automation, cfg.name]);
  useEffect(() => { load(); }, [load]);

  if (!d) return <div className="animate-pulse bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-white/5 rounded-xl h-64 w-full" />;
  const ready = d.catalogReady && d.enabled && d.paid;

  async function run(fn: () => Promise<{ ok: boolean; error?: string }>, ok: string, after?: () => void) {
    setBusy(true); const x = await fn(); setBusy(false);
    if (!x.ok) return toast.error(x.error || "Something went wrong.");
    toast.success(ok); after?.(); load();
  }

  const row = (r: any) => (
    <li key={r.id} className="py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 truncate">
          {r.priority === "high" && <span className="mr-2 rounded bg-red-500/15 px-1.5 py-0.5 text-[10px] font-bold uppercase text-red-500">{r.fields?.exception ? "Exception" : "Urgent"}</span>}
          <span className="font-medium">{r.name || "Caller"}</span><span className="text-slate-500">{r.phone ? ` · ${r.phone}` : ""}{r.email ? ` · ${r.email}` : ""}</span>
        </p>
        <select className={`${input} !w-auto text-xs`} value={r.status} onChange={(e) => run(() => setIntakeStatus(automation, r.id, e.target.value), "Updated.")}>
          {cfg.statuses.map((s) => <option key={s} value={s}>{cap(s)}</option>)}
        </select>
      </div>
      <p className="mt-1 text-slate-600 dark:text-slate-300">{r.summary}</p>
      <p className="mt-1 text-xs text-slate-500">
        {cfg.fields.filter((fl) => r.fields?.[fl.key]).map((fl) => `${fl.label}: ${r.fields[fl.key]}`).join(" · ")}
        {r.fields?.exception ? ` · ${r.fields.exception}` : ""}
      </p>
      <p className="text-xs text-slate-400">{new Date(r.created_at).toLocaleString()} · {r.source === "voice" ? "from a call" : "added by hand"}</p>
    </li>
  );

  return (
    <div className="space-y-4">
      {!d.catalogReady && <div className={`${card} text-sm`}>{cfg.name} isn't available on your account yet.</div>}
      {d.catalogReady && !d.paid && <div className={`${card} text-sm`}>{cfg.name} is available on paid plans. <Link href="/billing" className="underline">See plans</Link>.</div>}
      {d.catalogReady && d.paid && !d.enabled && <div className={`${card} text-sm`}>{cfg.name} is off. It switches on with {cfg.systemHint}, or from the <Link href="/automations" className="underline">Automations</Link> page.</div>}
      {ready && <div className={`${card} text-sm text-slate-600 dark:text-slate-300`}>{cfg.name} needs no setup. {cfg.blurb} Each one uses {d.creditCost} credit.</div>}

      <div className="grid grid-cols-3 gap-3">
        {[[`All ${cfg.plural}`, d.stats.total], ["Waiting for review", d.stats.waiting], ["Urgent", d.stats.urgent]].map(([k, x]) => (
          <div key={String(k)} className={card}><p className="text-xs text-slate-500">{k}</p><p className="text-xl font-semibold">{x}</p></div>
        ))}
      </div>

      {d.waiting.length > 0 && <div className={card}><h3 className="mb-1 text-sm font-semibold">Waiting for review</h3><ul className="divide-y divide-slate-200 dark:divide-white/10 text-sm">{d.waiting.map(row)}</ul></div>}

      <div className={`${card} space-y-3`}>
        <h3 className="text-sm font-semibold">Alerts{cfg.extras.length ? " and rules" : ""} (all optional)</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label className={lbl}>Alert phone (blank uses your business phone)</label><input className={input} value={f.alert_phone} onChange={(e) => setF({ ...f, alert_phone: e.target.value })} placeholder="+1…" /></div>
          <div className="space-y-2 text-sm sm:pt-5">
            <label className="flex items-center gap-2"><input type="checkbox" checked={f.alert_sms} onChange={(e) => setF({ ...f, alert_sms: e.target.checked })} /> Text me urgent ones</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={f.alert_email} onChange={(e) => setF({ ...f, alert_email: e.target.checked })} /> Email me every one</label>
          </div>
        </div>
        {cfg.extras.map((e) => (
          <div key={e.key}><label className={lbl}>{e.label}</label>
            {e.type === "textarea" ? <textarea className={`${input} min-h-[70px]`} value={f.extra[e.key] || ""} onChange={(ev) => setF({ ...f, extra: { ...f.extra, [e.key]: ev.target.value } })} />
              : <input className={input} inputMode={e.type === "number" ? "numeric" : undefined} value={f.extra[e.key] || ""} onChange={(ev) => setF({ ...f, extra: { ...f.extra, [e.key]: ev.target.value } })} />}</div>
        ))}
        <button className={btnPrimary} disabled={busy} onClick={() => run(() => saveIntakeSettings(automation, f), "Saved.")}>Save</button>
      </div>

      {ready && (
        <div className={`${card} space-y-3`}>
          <h3 className="text-sm font-semibold">Log one by hand</h3>
          <div className="grid gap-3 sm:grid-cols-3">
            <input className={input} placeholder="Name" value={m.name} onChange={(e) => setM({ ...m, name: e.target.value })} />
            <input className={input} placeholder="Phone" value={m.phone} onChange={(e) => setM({ ...m, phone: e.target.value })} />
            <input className={input} placeholder="Email" value={m.email} onChange={(e) => setM({ ...m, email: e.target.value })} />
            {cfg.fields.map((fl) => <input key={fl.key} className={input} placeholder={fl.label} value={m.fields[fl.key] || ""} onChange={(e) => setM({ ...m, fields: { ...m.fields, [fl.key]: e.target.value } })} />)}
          </div>
          <textarea className={`${input} min-h-[70px]`} placeholder={cfg.summaryLabel} value={m.summary} onChange={(e) => setM({ ...m, summary: e.target.value })} />
          <button className={btnPrimary} disabled={busy || m.summary.trim().length < 8} onClick={() => run(() => addIntakeManual(automation, m), "Logged.", () => setM({ name: "", phone: "", email: "", summary: "", fields: {} }))}>Log {cfg.noun}</button>
        </div>
      )}

      <div className={card}><h3 className="mb-1 text-sm font-semibold">Recent {cfg.plural}</h3>
        {d.recent.length === 0 ? <p className="text-sm text-slate-500">Nothing yet.</p> : <ul className="divide-y divide-slate-200 dark:divide-white/10 text-sm">{d.recent.map(row)}</ul>}</div>
    </div>
  );
}
