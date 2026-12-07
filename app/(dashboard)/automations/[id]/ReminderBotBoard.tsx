"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { getReminderBotData, saveReminderBotSettings } from "@/lib/actions/reminderbot-actions";
import {
  RECALL_MONTH_OPTIONS, DEFAULT_RECALL_MONTHS, DEFAULT_SMS_24H, DEFAULT_SMS_1H, DEFAULT_EMAIL_SUBJECT, DEFAULT_EMAIL_BODY,
  DEFAULT_RECALL_SMS, DEFAULT_RECALL_EMAIL_SUBJECT, DEFAULT_RECALL_EMAIL_BODY,
} from "@/lib/reminderbot";
import { card, input, btnPrimary, lbl } from "@/components/automation-ui";

type Data = Awaited<ReturnType<typeof getReminderBotData>>;
const EMPTY = {
  auto_24h: true, auto_1h: true, channel_pref: "auto", sms_24h_body: "", sms_1h_body: "", email_subject: "", email_body: "",
  recall_months: DEFAULT_RECALL_MONTHS as number, recall_sms_body: "", recall_email_subject: "", recall_email_body: "",
};

// One board for both: ReminderBot (mode "reminder") and RecallBot (mode "recall") share settings and the same sending engine.
export default function ReminderBotBoard({ mode }: { mode: "reminder" | "recall" }) {
  const name = mode === "recall" ? "RecallBot" : "ReminderBot";
  const [d, setD] = useState<Data | null>(null);
  const [f, setF] = useState({ ...EMPTY });
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const x = await getReminderBotData(mode);
      setD(x);
      const s: any = x.settings;
      if (s) setF({
        auto_24h: s.auto_24h !== false, auto_1h: s.auto_1h !== false, channel_pref: s.channel_pref || "auto",
        sms_24h_body: s.sms_24h_body || "", sms_1h_body: s.sms_1h_body || "", email_subject: s.email_subject || "", email_body: s.email_body || "",
        recall_months: s.recall_months || DEFAULT_RECALL_MONTHS, recall_sms_body: s.recall_sms_body || "",
        recall_email_subject: s.recall_email_subject || "", recall_email_body: s.recall_email_body || "",
      });
    } catch { toast.error(`Could not load ${name}.`); }
  }, [mode, name]);
  useEffect(() => { load(); }, [load]);

  if (!d) return <div className="animate-pulse bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-white/5 rounded-xl h-64 w-full" />;
  const ready = d.catalogReady && d.enabled && d.paid;

  async function save() {
    setSaving(true);
    const r = await saveReminderBotSettings(f);
    setSaving(false);
    if (!r.ok) return toast.error(r.error);
    toast.success("Saved."); load();
  }
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  const stats = mode === "recall"
    ? [["Recall messages sent (30 days)", d.recallStats.sent], ["Couldn't deliver", d.recallStats.failed]]
    : [["24h reminders sent", d.reminderStats.sent24], ["1h reminders sent", d.reminderStats.sent1], ["Confirmed by reply", d.reminderStats.confirmed], ["Can't make it", d.reminderStats.needsReview]];

  return (
    <div className="space-y-4">
      {!d.catalogReady && <div className={`${card} text-sm`}>{name} isn't available on your account yet.</div>}
      {d.catalogReady && !d.paid && <div className={`${card} text-sm`}>{name} is available on paid plans. <Link href="/billing" className="underline">See plans</Link>.</div>}
      {d.catalogReady && d.paid && !d.enabled && <div className={`${card} text-sm`}>{name} is off. Turn it on from the <Link href="/automations" className="underline">Automations</Link> page.</div>}
      {ready && (
        <div className={`${card} text-sm text-slate-600 dark:text-slate-300`}>
          {mode === "recall"
            ? `RecallBot messages clients who haven't visited for ${f.recall_months} months and have nothing booked, once per visit. Each message uses ${d.creditCost} credit.`
            : `ReminderBot texts or emails each client 24 hours and 1 hour before their appointment. They can reply 1 to confirm or 2 if they can't make it, and you get an alert for 2. Each reminder uses ${d.creditCost} credit.`}
        </div>
      )}

      <div className={`grid grid-cols-2 gap-3 ${mode === "recall" ? "sm:grid-cols-2" : "sm:grid-cols-4"}`}>
        {stats.map(([k, v]) => (
          <div key={String(k)} className={card}><p className="text-xs text-slate-500">{k}</p><p className="text-xl font-semibold">{v}</p></div>
        ))}
      </div>
      {mode === "reminder" && <p className="text-xs text-slate-500">Counts cover appointments in the last 30 days.</p>}

      {mode === "reminder" && d.attention.length > 0 && (
        <div className={card}>
          <h3 className="mb-2 text-sm font-semibold">Clients who can&apos;t make it</h3>
          <ul className="divide-y divide-slate-200 dark:divide-white/10 text-sm">
            {d.attention.map((r: any) => (
              <li key={r.id} className="py-2">{r.client_name || "Client"} <span className="text-slate-500">· {r.client_phone} · {new Date(r.appointment_start).toLocaleString()}</span></li>
            ))}
          </ul>
        </div>
      )}

      <div className={`${card} space-y-3`}>
        <h3 className="text-sm font-semibold">Settings</h3>
        <div className="flex flex-wrap items-center gap-4 text-sm">
          {mode === "reminder" ? (
            <>
              <label className="flex items-center gap-2"><input type="checkbox" checked={f.auto_24h} onChange={set("auto_24h")} /> Send 24 hours before</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={f.auto_1h} onChange={set("auto_1h")} /> Send 1 hour before</label>
            </>
          ) : (
            <label className="flex items-center gap-2">Message clients who haven&apos;t visited for
              <select className={`${input} !w-auto`} value={f.recall_months} onChange={(e) => setF({ ...f, recall_months: Number(e.target.value) })}>
                {RECALL_MONTH_OPTIONS.map((n) => <option key={n} value={n}>{n} months</option>)}
              </select>
            </label>
          )}
          <label className="flex items-center gap-2">Send by
            <select className={`${input} !w-auto`} value={f.channel_pref} onChange={set("channel_pref")}>
              <option value="auto">{mode === "recall" ? "Email, else text" : "Text, else email"}</option><option value="sms">Text only</option><option value="email">Email only</option>
            </select>
          </label>
        </div>
        <details className="text-sm"><summary className="cursor-pointer text-slate-500">Message wording (optional)</summary>
          <div className="mt-2 space-y-2">
            <p className="text-xs text-slate-500">You can use {"{name}"}, {"{business_name}"}{mode === "reminder" ? " and {when}" : ""}.</p>
            {mode === "reminder" ? (
              <>
                <div><label className={lbl}>24-hour text</label><textarea className={`${input} min-h-[70px]`} value={f.sms_24h_body} onChange={set("sms_24h_body")} placeholder={DEFAULT_SMS_24H} /></div>
                <div><label className={lbl}>1-hour text</label><textarea className={`${input} min-h-[70px]`} value={f.sms_1h_body} onChange={set("sms_1h_body")} placeholder={DEFAULT_SMS_1H} /></div>
                <div><label className={lbl}>Email subject</label><input className={input} value={f.email_subject} onChange={set("email_subject")} placeholder={DEFAULT_EMAIL_SUBJECT} /></div>
                <div><label className={lbl}>Email body</label><textarea className={`${input} min-h-[110px]`} value={f.email_body} onChange={set("email_body")} placeholder={DEFAULT_EMAIL_BODY} /></div>
              </>
            ) : (
              <>
                <div><label className={lbl}>Text message</label><textarea className={`${input} min-h-[70px]`} value={f.recall_sms_body} onChange={set("recall_sms_body")} placeholder={DEFAULT_RECALL_SMS} /></div>
                <div><label className={lbl}>Email subject</label><input className={input} value={f.recall_email_subject} onChange={set("recall_email_subject")} placeholder={DEFAULT_RECALL_EMAIL_SUBJECT} /></div>
                <div><label className={lbl}>Email body</label><textarea className={`${input} min-h-[110px]`} value={f.recall_email_body} onChange={set("recall_email_body")} placeholder={DEFAULT_RECALL_EMAIL_BODY} /></div>
              </>
            )}
          </div>
        </details>
        <button className={btnPrimary} onClick={save} disabled={saving}>{saving ? "Saving…" : "Save settings"}</button>
      </div>

      {mode === "recall" && (
        <div className={card}>
          <h3 className="mb-2 text-sm font-semibold">Recent recall messages</h3>
          {d.recentRecalls.length === 0 ? <p className="text-sm text-slate-500">None yet.</p> : (
            <ul className="divide-y divide-slate-200 dark:divide-white/10 text-sm">
              {d.recentRecalls.map((r: any) => (
                <li key={r.id} className="flex items-center justify-between gap-3 py-2">
                  <div className="min-w-0"><p className="truncate">{r.name || r.email || r.phone} <span className="text-slate-500">· {r.channel || "–"}</span></p>
                    <p className="text-xs text-slate-500">{new Date(r.created_at).toLocaleString()}</p></div>
                  <span className="shrink-0 text-xs">{r.status}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
