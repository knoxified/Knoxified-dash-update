"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { getCaseSyncData, saveCaseSyncSettings, setCaseStatus, addCaseManual } from "@/lib/actions/casesync-actions";
import { CASE_TYPES, STATUSES, DEFAULT_DECLINE } from "@/lib/casesync";
import { card, input, btnPrimary, lbl } from "@/components/automation-ui";

type Data = Awaited<ReturnType<typeof getCaseSyncData>>;

export default function CaseSyncBoard() {
  const [d, setD] = useState<Data | null>(null);
  const [f, setF] = useState({ accepted_areas: [] as string[], decline_message: "", alert_phone: "", alert_sms: true, alert_email: true });
  const [saving, setSaving] = useState(false);
  const [m, setM] = useState({ name: "", phone: "", email: "", case_type: "Other", summary: "" });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const x = await getCaseSyncData();
      setD(x);
      const s: any = x.settings;
      if (s) setF({ accepted_areas: s.accepted_areas || [], decline_message: s.decline_message || "", alert_phone: s.alert_phone || "", alert_sms: s.alert_sms !== false, alert_email: s.alert_email !== false });
    } catch { toast.error("Could not load CaseSync."); }
  }, []);
  useEffect(() => { load(); }, [load]);

  if (!d) return <div className="animate-pulse bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-white/5 rounded-xl h-64 w-full" />;
  const ready = d.catalogReady && d.enabled && d.paid;

  async function save() {
    setSaving(true);
    const r = await saveCaseSyncSettings(f);
    setSaving(false);
    if (!r.ok) return toast.error(r.error);
    toast.success("Saved."); load();
  }
  async function add() {
    setBusy(true);
    const r = await addCaseManual(m);
    setBusy(false);
    if (!r.ok) return toast.error(r.error);
    toast.success("Inquiry logged."); setM({ name: "", phone: "", email: "", case_type: m.case_type, summary: "" }); load();
  }
  async function status(id: string, s: string) {
    const r = await setCaseStatus(id, s);
    if (!r.ok) return toast.error(r.error);
    load();
  }
  const toggleArea = (a: string) => setF({ ...f, accepted_areas: f.accepted_areas.includes(a) ? f.accepted_areas.filter((x) => x !== a) : [...f.accepted_areas, a] });

  const row = (r: any) => (
    <li key={r.id} className="py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 truncate">
          {r.urgency === "high" && <span className="mr-2 rounded bg-red-500/15 px-1.5 py-0.5 text-[10px] font-bold uppercase text-red-500">Urgent</span>}
          <span className="font-medium">{r.name || "Caller"}</span>
          <span className="text-slate-500"> · {r.case_type}{r.phone ? ` · ${r.phone}` : ""}{r.email ? ` · ${r.email}` : ""}</span>
        </p>
        <select className={`${input} !w-auto text-xs`} value={r.status} onChange={(e) => status(r.id, e.target.value)}>
          {STATUSES.map((s) => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}
        </select>
      </div>
      <p className="mt-1 text-slate-600 dark:text-slate-300">{r.summary}</p>
      <p className="mt-1 text-xs text-slate-500">
        {new Date(r.created_at).toLocaleString()} · {r.source === "voice" ? "from a call" : "added by hand"}{r.fit === "out_of_scope" ? " · outside your practice areas" : ""}{r.incident_date ? ` · when: ${r.incident_date}` : ""}
      </p>
    </li>
  );

  return (
    <div className="space-y-4">
      {!d.catalogReady && <div className={`${card} text-sm`}>CaseSync isn&apos;t available on your account yet.</div>}
      {d.catalogReady && !d.paid && <div className={`${card} text-sm`}>CaseSync is available on paid plans. <Link href="/billing" className="underline">See plans</Link>.</div>}
      {d.catalogReady && d.paid && !d.enabled && <div className={`${card} text-sm`}>CaseSync is off. It switches on with your Legal system, or from the <Link href="/automations" className="underline">Automations</Link> page.</div>}
      {ready && <div className={`${card} text-sm text-slate-600 dark:text-slate-300`}>CaseSync runs on its own. When a caller describes a legal matter, your agent records it, checks it against your practice areas, flags urgent ones and alerts you. Each in-scope inquiry uses {d.creditCost} credit; inquiries outside your areas are free.</div>}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[["Inquiries", d.stats.total], ["Waiting for review", d.stats.newCount], ["Urgent", d.stats.urgent], ["Outside your areas", d.stats.outOfScope]].map(([k, v]) => (
          <div key={String(k)} className={card}><p className="text-xs text-slate-500">{k}</p><p className="text-xl font-semibold">{v}</p></div>
        ))}
      </div>

      {d.queue.length > 0 && (
        <div className={card}>
          <h3 className="mb-1 text-sm font-semibold">Waiting for review</h3>
          <ul className="divide-y divide-slate-200 dark:divide-white/10 text-sm">{d.queue.map(row)}</ul>
        </div>
      )}

      <div className={`${card} space-y-3`}>
        <h3 className="text-sm font-semibold">Your firm&apos;s criteria</h3>
        <div>
          <label className={lbl}>Practice areas you take (leave all unticked to take everything)</label>
          <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
            {CASE_TYPES.map((a) => (
              <label key={a} className="flex items-center gap-2"><input type="checkbox" checked={f.accepted_areas.includes(a)} onChange={() => toggleArea(a)} /> {a}</label>
            ))}
          </div>
        </div>
        <div><label className={lbl}>What the agent says when a matter is outside your areas</label>
          <textarea className={`${input} min-h-[70px]`} value={f.decline_message} onChange={(e) => setF({ ...f, decline_message: e.target.value })} placeholder={DEFAULT_DECLINE} /></div>
        <div className="grid gap-3 sm:grid-cols-3">
          <div><label className={lbl}>Alert phone (blank uses your business phone)</label><input className={input} value={f.alert_phone} onChange={(e) => setF({ ...f, alert_phone: e.target.value })} placeholder="+1…" /></div>
          <label className="flex items-center gap-2 text-sm sm:mt-6"><input type="checkbox" checked={f.alert_sms} onChange={(e) => setF({ ...f, alert_sms: e.target.checked })} /> Text me new inquiries</label>
          <label className="flex items-center gap-2 text-sm sm:mt-6"><input type="checkbox" checked={f.alert_email} onChange={(e) => setF({ ...f, alert_email: e.target.checked })} /> Email me new inquiries</label>
        </div>
        <button className={btnPrimary} onClick={save} disabled={saving}>{saving ? "Saving…" : "Save criteria"}</button>
      </div>

      {ready && (
        <div className={`${card} space-y-3`}>
          <h3 className="text-sm font-semibold">Log an inquiry by hand</h3>
          <div className="grid gap-3 sm:grid-cols-4">
            <input className={input} placeholder="Name" value={m.name} onChange={(e) => setM({ ...m, name: e.target.value })} />
            <input className={input} placeholder="Phone" value={m.phone} onChange={(e) => setM({ ...m, phone: e.target.value })} />
            <input className={input} placeholder="Email" value={m.email} onChange={(e) => setM({ ...m, email: e.target.value })} />
            <select className={input} value={m.case_type} onChange={(e) => setM({ ...m, case_type: e.target.value })}>{CASE_TYPES.map((t) => <option key={t}>{t}</option>)}</select>
          </div>
          <textarea className={`${input} min-h-[80px]`} placeholder="What happened?" value={m.summary} onChange={(e) => setM({ ...m, summary: e.target.value })} />
          <button className={btnPrimary} onClick={add} disabled={busy || m.summary.trim().length < 10}>{busy ? "Logging…" : "Log inquiry"}</button>
        </div>
      )}

      <div className={card}>
        <h3 className="mb-1 text-sm font-semibold">Recent inquiries</h3>
        {d.recent.length === 0 ? <p className="text-sm text-slate-500">No inquiries yet.</p> : <ul className="divide-y divide-slate-200 dark:divide-white/10 text-sm">{d.recent.map(row)}</ul>}
      </div>
    </div>
  );
}
