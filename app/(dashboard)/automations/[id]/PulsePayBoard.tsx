"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { getPulsePayData, savePulsePaySettings } from "@/lib/actions/pulsepay-actions";
import { PP_DEFAULT_DAYS } from "@/lib/pulsepay";
import { money } from "@/lib/estimate";
import { card, input, btnPrimary, lbl } from "@/components/automation-ui";

type Data = Awaited<ReturnType<typeof getPulsePayData>>;

export default function PulsePayBoard() {
  const [d, setD] = useState<Data | null>(null);
  const [f, setF] = useState({ days: PP_DEFAULT_DAYS.join(", "), alert_phone: "", alert_sms: true, alert_email: true });
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      const x = await getPulsePayData(); setD(x);
      const s: any = x.settings;
      if (s) setF({ days: (s.days || PP_DEFAULT_DAYS).join(", "), alert_phone: s.alert_phone || "", alert_sms: s.alert_sms !== false, alert_email: s.alert_email !== false });
    } catch { toast.error("Could not load PulsePay."); }
  }, []);
  useEffect(() => { load(); }, [load]);
  if (!d) return <div className="animate-pulse bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-white/5 rounded-xl h-64 w-full" />;
  const ready = d.catalogReady && d.enabled && d.paid;
  return (
    <div className="space-y-4">
      {!d.catalogReady && <div className={`${card} text-sm`}>PulsePay isn't available on your account yet.</div>}
      {d.catalogReady && !d.paid && <div className={`${card} text-sm`}>PulsePay is available on paid plans. <Link href="/billing" className="underline">See plans</Link>.</div>}
      {d.catalogReady && d.paid && !d.enabled && <div className={`${card} text-sm`}>PulsePay is off. It switches on with your system, or from the <Link href="/automations" className="underline">Automations</Link> page.</div>}
      {ready && <div className={`${card} text-sm text-slate-600 dark:text-slate-300`}>PulsePay needs no setup. It watches the invoices you send with InvoiceAI. When one passes its due date, the client gets a friendly text (or email if there is no phone) with a link to view and pay, then firmer reminders on the days below, and you are told if it is still unpaid after the last one. When a client phones and asks what they owe, your agent answers from their open invoices (only when they call from the number on file), texts them a secure pay link, and if they promise a date it pauses their reminders until then. Reminders go out between 9am and 7pm your time and stop as soon as the invoice is marked paid. Each reminder uses {d.creditCost} credit.</div>}
      <div className="grid grid-cols-3 gap-3">
        {[["Overdue invoices", d.stats.overdue], ["Amount overdue", d.stats.owed.toLocaleString()], ["Reminders sent", d.stats.sent]].map(([k, x]) => (
          <div key={String(k)} className={card}><p className="text-xs text-slate-500">{k}</p><p className="text-xl font-semibold">{x}</p></div>
        ))}
      </div>
      <div className={card}>
        <h3 className="mb-1 text-sm font-semibold">Overdue invoices</h3>
        {d.overdue.length === 0 ? <p className="text-sm text-slate-500">Nothing overdue.</p> : (
          <ul className="divide-y divide-slate-200 dark:divide-white/10 text-sm">
            {d.overdue.map((i: any) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span><span className="font-medium">{i.number}</span><span className="text-slate-500"> · {i.client} · {money(Number(i.total), i.currency || "USD")} · {i.days} days overdue</span></span>
                <span className="text-xs text-slate-500">{i.reminders} reminder{i.reminders === 1 ? "" : "s"} sent</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className={`${card} space-y-3`}>
        <h3 className="text-sm font-semibold">Schedule and alerts (optional)</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label className={lbl}>Days after the due date to remind</label><input className={input} value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })} placeholder="1, 7, 14" /></div>
          <div><label className={lbl}>Alert phone (blank uses your business phone)</label><input className={input} value={f.alert_phone} onChange={(e) => setF({ ...f, alert_phone: e.target.value })} placeholder="+1…" /></div>
        </div>
        <div className="flex flex-wrap gap-4 text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" checked={f.alert_sms} onChange={(e) => setF({ ...f, alert_sms: e.target.checked })} /> Text me when an invoice is still unpaid after the last reminder</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={f.alert_email} onChange={(e) => setF({ ...f, alert_email: e.target.checked })} /> Email me too</label>
        </div>
        <button className={btnPrimary} disabled={busy} onClick={async () => { setBusy(true); const r = await savePulsePaySettings(f); setBusy(false); r.ok ? (toast.success("Saved."), load()) : toast.error(r.error); }}>Save</button>
      </div>
    </div>
  );
}
