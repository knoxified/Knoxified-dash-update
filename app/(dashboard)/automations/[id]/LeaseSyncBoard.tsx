"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { getLeaseData, saveLeaseSettings, importLeases, setLeaseStatus, removeLease, connectLeaseSheet, disconnectLeaseSheet } from "@/lib/actions/leasesync-actions";
import { LEASE_STATUSES, DEFAULT_SMS, DEFAULT_DAYS } from "@/lib/leasesync";
import { card, input, btnPrimary, lbl } from "@/components/automation-ui";

type Data = Awaited<ReturnType<typeof getLeaseData>>;
const cap = (s: string) => s[0].toUpperCase() + s.slice(1).replace("_", " ");

export default function LeaseSyncBoard() {
  const [d, setD] = useState<Data | null>(null);
  const [f, setF] = useState({ days: DEFAULT_DAYS.join(", "), sms_body: "", email_subject: "", email_body: "", alert_phone: "", alert_sms: true, alert_email: true });
  const [paste, setPaste] = useState("");
  const [sheet, setSheet] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const x = await getLeaseData();
      setD(x);
      const s: any = x.settings;
      if (s?.sheet_url) setSheet(s.sheet_url);
      if (s) setF({ days: (s.days || DEFAULT_DAYS).join(", "), sms_body: s.sms_body || "", email_subject: s.email_subject || "", email_body: s.email_body || "", alert_phone: s.alert_phone || "", alert_sms: s.alert_sms !== false, alert_email: s.alert_email !== false });
    } catch { toast.error("Could not load LeaseSync."); }
  }, []);
  useEffect(() => { load(); }, [load]);

  if (!d) return <div className="animate-pulse bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-white/5 rounded-xl h-64 w-full" />;
  const ready = d.catalogReady && d.enabled && d.paid;

  async function run(fn: () => Promise<{ ok: boolean; error?: string; note?: string }>, ok: string, after?: () => void) {
    setBusy(true); const r = await fn(); setBusy(false);
    if (!r.ok) return toast.error(r.error || "Something went wrong.");
    toast.success(r.note || ok); after?.(); load();
  }

  return (
    <div className="space-y-4">
      {!d.catalogReady && <div className={`${card} text-sm`}>LeaseSync isn't available on your account yet.</div>}
      {d.catalogReady && !d.paid && <div className={`${card} text-sm`}>LeaseSync is available on paid plans. <Link href="/billing" className="underline">See plans</Link>.</div>}
      {d.catalogReady && d.paid && !d.enabled && <div className={`${card} text-sm`}>LeaseSync is off. It switches on with your Property system, or from the <Link href="/automations" className="underline">Automations</Link> page.</div>}
      {ready && <div className={`${card} text-sm text-slate-600 dark:text-slate-300`}>Connect your lease sheet once and LeaseSync does the rest. It texts each tenant at the days you choose before their lease ends (email if there is no phone), records their reply and tells you who is renewing. Each message uses {d.creditCost} credit. Messages go out between 9am and 7pm in your time zone. Tenants who phone can also ask when their lease ends or say they will renew, and your agent answers from your sheet and records it (only when they call from the number on file).</div>}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[["Leases tracked", d.stats.total], ["Ending within 90 days", d.stats.ending90], ["Renewing", d.stats.renewing], ["Not renewing", d.stats.notRenewing]].map(([k, x]) => (
          <div key={String(k)} className={card}><p className="text-xs text-slate-500">{k}</p><p className="text-xl font-semibold">{x}</p></div>
        ))}
      </div>

      <div className={`${card} space-y-3`}>
        <h3 className="text-sm font-semibold">Connect your lease sheet (recommended)</h3>
        <p className="text-xs text-slate-500">Keep your leases in a Google Sheet with columns for tenant name, phone, email, unit and lease end date. Share it as "Anyone with the link can view" and paste the link here once. LeaseSync re-reads it every few hours, so new tenants and changed dates are picked up with nothing to type here.</p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input className={input} value={sheet} onChange={(e) => setSheet(e.target.value)} placeholder="https://docs.google.com/spreadsheets/d/…" />
          <button className={btnPrimary} disabled={busy || !sheet.trim()} onClick={() => run(() => connectLeaseSheet(sheet), "Connected.")}>{d.settings?.sheet_url ? "Sync now" : "Connect"}</button>
          {d.settings?.sheet_url && <button className="text-xs text-red-500 underline" onClick={() => run(() => disconnectLeaseSheet(), "Disconnected.", () => setSheet(""))}>Disconnect</button>}
        </div>
        {d.settings?.sheet_url && <p className="text-xs text-slate-500">{d.settings.sheet_error ? <span className="text-red-500">{d.settings.sheet_error}</span> : d.settings.sheet_synced_at ? `Last read ${new Date(d.settings.sheet_synced_at).toLocaleString()}.` : "Waiting for the first read."}</p>}
      </div>

      <div className={`${card} space-y-3`}>
        <h3 className="text-sm font-semibold">Or add leases by hand</h3>
        <p className="text-xs text-slate-500">One lease per line: name, phone, email, unit, end date (YYYY-MM-DD). Phone or email can be left empty. Copying rows from a spreadsheet works too.</p>
        <textarea className={`${input} min-h-[110px] font-mono text-xs`} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={"Jane Doe, +15551234567, jane@email.com, Unit 4B, 2027-03-31"} />
        <button className={btnPrimary} disabled={busy || !paste.trim()} onClick={() => run(() => importLeases(paste), "Added.", () => setPaste(""))}>Add leases</button>
      </div>

      <div className={card}>
        <h3 className="mb-1 text-sm font-semibold">Leases</h3>
        {d.leases.length === 0 ? <p className="text-sm text-slate-500">No leases yet.</p> : (
          <ul className="divide-y divide-slate-200 dark:divide-white/10 text-sm">
            {d.leases.map((l: any) => (
              <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <p className="min-w-0 truncate"><span className="font-medium">{l.tenant_name}</span><span className="text-slate-500"> · {l.unit || "no unit"} · ends {l.lease_end} ({l.days_left >= 0 ? `${l.days_left} days` : "ended"}){l.last_sent_at ? " · contacted" : ""}{l.reply ? ` · replied "${l.reply}"` : ""}</span></p>
                <span className="flex items-center gap-2">
                  <select className={`${input} !w-auto text-xs`} value={l.status} onChange={(e) => run(() => setLeaseStatus(l.id, e.target.value), "Updated.")}>{LEASE_STATUSES.map((s) => <option key={s} value={s}>{cap(s)}</option>)}</select>
                  <button className="text-xs text-red-500 underline" onClick={() => run(() => removeLease(l.id), "Removed.")}>Remove</button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className={`${card} space-y-3`}>
        <h3 className="text-sm font-semibold">Schedule and wording</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label className={lbl}>Days before lease end to reach out</label><input className={input} value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })} placeholder="90, 60, 30" /></div>
          <div><label className={lbl}>Alert phone (blank uses your business phone)</label><input className={input} value={f.alert_phone} onChange={(e) => setF({ ...f, alert_phone: e.target.value })} placeholder="+1…" /></div>
        </div>
        <div><label className={lbl}>Text message ({"{name} {unit} {date} {days} {business}"} are filled in)</label><textarea className={`${input} min-h-[70px]`} value={f.sms_body} onChange={(e) => setF({ ...f, sms_body: e.target.value })} placeholder={DEFAULT_SMS} /></div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label className={lbl}>Email subject (optional)</label><input className={input} value={f.email_subject} onChange={(e) => setF({ ...f, email_subject: e.target.value })} /></div>
          <div className="space-y-2 text-sm sm:pt-5">
            <label className="flex items-center gap-2"><input type="checkbox" checked={f.alert_sms} onChange={(e) => setF({ ...f, alert_sms: e.target.checked })} /> Text me when a tenant won't renew</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={f.alert_email} onChange={(e) => setF({ ...f, alert_email: e.target.checked })} /> Email me every reply</label>
          </div>
        </div>
        <div><label className={lbl}>Email body (optional)</label><textarea className={`${input} min-h-[80px]`} value={f.email_body} onChange={(e) => setF({ ...f, email_body: e.target.value })} /></div>
        <button className={btnPrimary} disabled={busy} onClick={() => run(() => saveLeaseSettings(f), "Saved.")}>Save</button>
      </div>
    </div>
  );
}
