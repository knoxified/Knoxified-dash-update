"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { getProofPulseData, saveProofPulseSettings, sendReviewManual } from "@/lib/actions/proofpulse-actions";
import { DELAY_OPTIONS, DEFAULT_SMS, DEFAULT_EMAIL_SUBJECT, DEFAULT_EMAIL_BODY } from "@/lib/proofpulse";
import { card, input, btnPrimary, lbl } from "@/components/automation-ui";

type Data = Awaited<ReturnType<typeof getProofPulseData>>;
const stars = (n: number) => "★".repeat(n) + "☆".repeat(5 - n);

export default function ProofPulseBoard() {
  const [d, setD] = useState<Data | null>(null);
  const [f, setF] = useState({ google_url: "", yelp_url: "", trustpilot_url: "", delay_days: 2, auto_send: true, channel_pref: "auto", sms_body: "", email_subject: "", email_body: "" });
  const [saving, setSaving] = useState(false);
  const [m, setM] = useState({ name: "", phone: "", email: "", channel: "auto" });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const x = await getProofPulseData();
      setD(x);
      const s: any = x.settings;
      if (s) setF({ google_url: s.google_url || "", yelp_url: s.yelp_url || "", trustpilot_url: s.trustpilot_url || "", delay_days: s.delay_days || 2, auto_send: s.auto_send !== false, channel_pref: s.channel_pref || "auto", sms_body: s.sms_body || "", email_subject: s.email_subject || "", email_body: s.email_body || "" });
    } catch { toast.error("Could not load ProofPulse."); }
  }, []);
  useEffect(() => { load(); }, [load]);

  if (!d) return <div className="animate-pulse bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-white/5 rounded-xl h-64 w-full" />;
  const ready = d.catalogReady && d.enabled && d.paid;

  async function save() {
    setSaving(true);
    const r = await saveProofPulseSettings(f);
    setSaving(false);
    if (!r.ok) return toast.error(r.error);
    toast.success("Saved."); load();
  }
  async function send() {
    setBusy(true);
    const r = await sendReviewManual(m);
    setBusy(false);
    if (!r.ok) return toast.error(r.error);
    toast.success("Review request sent."); setM({ name: "", phone: "", email: "", channel: m.channel }); load();
  }
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });

  return (
    <div className="space-y-4">
      {!d.catalogReady && <div className={`${card} text-sm`}>ProofPulse isn't available on your account yet.</div>}
      {d.catalogReady && !d.paid && <div className={`${card} text-sm`}>ProofPulse is available on paid plans. <Link href="/billing" className="underline">See plans</Link>.</div>}
      {d.catalogReady && d.paid && !d.enabled && <div className={`${card} text-sm`}>ProofPulse is off. Turn it on from the <Link href="/automations" className="underline">Automations</Link> page.</div>}
      {ready && <div className={`${card} text-sm text-slate-600 dark:text-slate-300`}>ProofPulse asks every customer for an honest review after their appointment. Everyone who rates you gets your public review links. Customers who rate you 3 stars or below can also send you a private message, and you get an alert. Each request uses {d.creditCost} credit.</div>}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[["Requests sent", d.stats.sent], ["Rated", d.stats.rated], ["Average", d.stats.avg ?? "–"], ["Opened a review link", d.stats.clicked]].map(([k, v]) => (
          <div key={String(k)} className={card}><p className="text-xs text-slate-500">{k}</p><p className="text-xl font-semibold">{v}</p></div>
        ))}
      </div>

      {d.attention.length > 0 && (
        <div className={card}>
          <h3 className="mb-2 text-sm font-semibold">Needs your attention</h3>
          <ul className="divide-y divide-slate-200 dark:divide-white/10 text-sm">
            {d.attention.map((r: any) => (
              <li key={r.id} className="py-2">
                <p><span className="text-amber-500">{stars(r.rating)}</span> {r.name || "Customer"} <span className="text-slate-500">· {[r.phone, r.email].filter(Boolean).join(" · ")}</span></p>
                {r.feedback ? <p className="mt-1 text-slate-600 dark:text-slate-300">"{r.feedback}"</p> : <p className="mt-1 text-xs text-slate-500">No message left.</p>}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className={`${card} space-y-3`}>
        <h3 className="text-sm font-semibold">Settings</h3>
        <div className="grid gap-3 sm:grid-cols-3">
          <div><label className={lbl}>Google review link</label><input className={input} value={f.google_url} onChange={set("google_url")} placeholder="https://g.page/r/…/review" /></div>
          <div><label className={lbl}>Yelp link (optional)</label><input className={input} value={f.yelp_url} onChange={set("yelp_url")} /></div>
          <div><label className={lbl}>Trustpilot link (optional)</label><input className={input} value={f.trustpilot_url} onChange={set("trustpilot_url")} /></div>
        </div>
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" checked={f.auto_send} onChange={set("auto_send")} /> Send automatically after appointments</label>
          <label className="flex items-center gap-2">Wait
            <select className={`${input} !w-auto`} value={f.delay_days} onChange={(e) => setF({ ...f, delay_days: Number(e.target.value) })}>{DELAY_OPTIONS.map((n) => <option key={n} value={n}>{n} day{n > 1 ? "s" : ""}</option>)}</select> after the appointment
          </label>
          <label className="flex items-center gap-2">Send by
            <select className={`${input} !w-auto`} value={f.channel_pref} onChange={set("channel_pref")}><option value="auto">Email, else text</option><option value="email">Email only</option><option value="sms">Text only</option></select>
          </label>
        </div>
        <details className="text-sm"><summary className="cursor-pointer text-slate-500">Message wording (optional)</summary>
          <div className="mt-2 space-y-2">
            <p className="text-xs text-slate-500">You can use {"{name}"}, {"{business_name}"} and {"{link}"}.</p>
            <div><label className={lbl}>Text message</label><textarea className={`${input} min-h-[70px]`} value={f.sms_body} onChange={set("sms_body")} placeholder={DEFAULT_SMS} /></div>
            <div><label className={lbl}>Email subject</label><input className={input} value={f.email_subject} onChange={set("email_subject")} placeholder={DEFAULT_EMAIL_SUBJECT} /></div>
            <div><label className={lbl}>Email body</label><textarea className={`${input} min-h-[110px]`} value={f.email_body} onChange={set("email_body")} placeholder={DEFAULT_EMAIL_BODY} /></div>
          </div>
        </details>
        <button className={btnPrimary} onClick={save} disabled={saving}>{saving ? "Saving…" : "Save settings"}</button>
      </div>

      {ready && (
        <div className={`${card} space-y-3`}>
          <h3 className="text-sm font-semibold">Send a request now</h3>
          <div className="grid gap-3 sm:grid-cols-3">
            <input className={input} placeholder="Name" value={m.name} onChange={(e) => setM({ ...m, name: e.target.value })} />
            <input className={input} placeholder="Phone" value={m.phone} onChange={(e) => setM({ ...m, phone: e.target.value })} />
            <input className={input} placeholder="Email" value={m.email} onChange={(e) => setM({ ...m, email: e.target.value })} />
          </div>
          <button className={btnPrimary} onClick={send} disabled={busy || (!m.phone.trim() && !m.email.trim())}>{busy ? "Sending…" : "Send request"}</button>
        </div>
      )}

      <div className={card}>
        <h3 className="mb-2 text-sm font-semibold">Recent requests</h3>
        {d.recent.length === 0 ? <p className="text-sm text-slate-500">No requests yet.</p> : (
          <ul className="divide-y divide-slate-200 dark:divide-white/10 text-sm">
            {d.recent.map((r: any) => (
              <li key={r.id} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0"><p className="truncate">{r.name || r.email || r.phone} <span className="text-slate-500">· {r.channel} · {r.source === "auto" ? "automatic" : "manual"}</span></p>
                  <p className="text-xs text-slate-500">{new Date(r.created_at).toLocaleString()}</p></div>
                <span className="shrink-0 text-xs">{r.rating != null ? <span className="text-amber-500">{stars(r.rating)}{r.clicked_public_at ? " · opened review link" : ""}</span> : r.status}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
