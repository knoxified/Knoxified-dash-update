"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  getOmniPulseData, saveSmsAccount, removeSmsAccount, sendTestSms, addSmsContacts, deleteSmsContact,
  optOutSmsContact, saveSmsTemplate, resetSmsTemplate, sendOmniPulse,
} from "@/lib/actions/omnipulse-actions";
import { CONSENT_SOURCES, DEFAULT_TEMPLATES, EVENT_LABELS, EVENT_TYPES, SMS_AUTO_FIELDS, type EventType } from "@/lib/omnipulse";
import { extractFields, fieldLabel } from "@/lib/docuflow";

type Data = Awaited<ReturnType<typeof getOmniPulseData>>;
type Tab = "send" | "contacts" | "messages" | "setup";

const card = "bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-white/5 rounded-xl p-4";
const input = "w-full rounded-lg border border-slate-300 dark:border-white/10 bg-transparent px-3 py-2 text-sm text-slate-900 dark:text-white placeholder:text-slate-400";
const btn = "rounded-lg px-3 py-2 text-sm font-medium transition-colors disabled:opacity-50";
const btnPrimary = `${btn} bg-blue-600 text-white hover:bg-blue-500`;
const btnGhost = `${btn} border border-slate-300 dark:border-white/10 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/5`;
const lbl = "block text-xs font-medium text-slate-500 dark:text-[#888] mb-1";

export default function OmniPulseBoard() {
  const [data, setData] = useState<Data | null>(null);
  const [tab, setTab] = useState<Tab>("send");

  const load = useCallback(async () => {
    try { setData(await getOmniPulseData()); } catch { toast.error("Could not load OmniPulse."); }
  }, []);
  useEffect(() => { load(); }, [load]);

  if (!data) return <div className="animate-pulse bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-white/5 rounded-xl h-64 w-full" />;

  return (
    <div className="space-y-4">
      {!data.catalogReady && <div className={`${card} text-sm`}>OmniPulse isn't available on your account yet.</div>}
      {data.catalogReady && !data.enabled && (
        <div className={`${card} text-sm`}>OmniPulse is off. Turn it on from the <Link href="/automations" className="underline">Automations</Link> page to send texts.</div>
      )}
      {!data.account?.verified && (
        <div className={`${card} text-sm`}>
          Texts go out from your own Twilio or SignalWire number. <button className="underline" onClick={() => setTab("setup")}>Connect it in Setup</button> to get started. It takes about two minutes.
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {(["send", "contacts", "messages", "setup"] as Tab[]).map((t) => (
          <button key={t} className={tab === t ? btnPrimary : btnGhost} onClick={() => setTab(t)}>{t[0].toUpperCase() + t.slice(1)}</button>
        ))}
      </div>

      {tab === "send" && <Send data={data} reload={load} />}
      {tab === "contacts" && <Contacts data={data} reload={load} />}
      {tab === "messages" && (
        <div className="space-y-3">
          {data.messages.length === 0 && <div className={`${card} text-sm text-slate-500`}>No texts sent yet.</div>}
          {data.messages.map((m: any) => (
            <div key={m.id} className={card}>
              <p className="text-xs text-slate-500">{m.to_number} · {new Date(m.created_at).toLocaleString()}</p>
              <p className="mt-1 text-sm text-slate-900 dark:text-white">{m.body}</p>
            </div>
          ))}
        </div>
      )}
      {tab === "setup" && <Setup data={data} reload={load} />}
    </div>
  );
}

// ---------------- Send ----------------

function Send({ data, reload }: { data: Data; reload: () => Promise<void> }) {
  const [event, setEvent] = useState<EventType>("purchase");
  const [picked, setPicked] = useState<string[]>([]);
  const [values, setValues] = useState<Record<string, string>>({});
  const [body, setBody] = useState<string>("");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);

  const template = data.templates[event] || DEFAULT_TEMPLATES[event];
  const custom = extractFields(template).filter((f) => !(SMS_AUTO_FIELDS as readonly string[]).includes(f));
  const textable = data.contacts.filter((c: any) => !c.opted_out);

  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= data.maxPerSend ? p : [...p, id]));

  return (
    <div className="space-y-4">
      <div className={`${card} space-y-3`}>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className={lbl}>Event</label>
            <select className={input} value={event} onChange={(e) => { setEvent(e.target.value as EventType); setValues({}); setEditing(false); }}>
              {EVENT_TYPES.map((t) => <option key={t} value={t}>{EVENT_LABELS[t]}</option>)}
            </select>
          </div>
        </div>

        <div className="rounded-lg bg-slate-50 dark:bg-white/5 p-3 text-sm text-slate-700 dark:text-slate-200">
          {editing ? (
            <div className="space-y-2">
              <textarea className={input} rows={3} value={body} onChange={(e) => setBody(e.target.value)} />
              <p className="text-xs text-slate-500">Use {"{{name}}"} and {"{{business_name}}"} for automatic details. Any other {"{{field}}"} is filled in when you send. Keep a "Reply STOP" line in.</p>
              <div className="flex gap-2">
                <button className={btnPrimary} onClick={async () => { const r = await saveSmsTemplate(event, body); if (r.ok) { toast.success("Message saved."); setEditing(false); await reload(); } else toast.error(r.error); }}>Save message</button>
                <button className={btnGhost} onClick={async () => { const r = await resetSmsTemplate(event); if (r.ok) { toast.success("Reset to default."); setEditing(false); await reload(); } else toast.error(r.error); }}>Reset to default</button>
                <button className={btnGhost} onClick={() => setEditing(false)}>Cancel</button>
              </div>
            </div>
          ) : (
            <div className="flex items-start justify-between gap-3">
              <p>{template}</p>
              <button className={btnGhost} onClick={() => { setBody(template); setEditing(true); }}>Edit</button>
            </div>
          )}
        </div>

        {custom.length > 0 && (
          <div className="grid gap-3 sm:grid-cols-2">
            {custom.map((f) => (
              <div key={f}><label className={lbl}>{fieldLabel(f)}</label>
                <input className={input} value={values[f] || ""} onChange={(e) => setValues({ ...values, [f]: e.target.value })} /></div>
            ))}
          </div>
        )}
      </div>

      <div className={`${card} space-y-2`}>
        <p className="text-sm font-medium text-slate-900 dark:text-white">Who should get it? ({picked.length} picked, up to {data.maxPerSend} at a time)</p>
        {textable.length === 0 && <p className="text-sm text-slate-500">No contacts yet. Add some in the Contacts tab.</p>}
        <div className="max-h-64 overflow-y-auto space-y-1">
          {textable.map((c: any) => (
            <label key={c.id} className="flex items-center gap-2 text-sm text-slate-800 dark:text-slate-200">
              <input type="checkbox" checked={picked.includes(c.id)} onChange={() => toggle(c.id)} />
              <span className="truncate">{c.name || "No name"} · {c.phone}</span>
            </label>
          ))}
        </div>
      </div>

      <button className={btnPrimary} disabled={busy || picked.length === 0 || !data.enabled || !data.account?.verified} onClick={async () => {
        if (!confirm(`Send this text to ${picked.length} ${picked.length === 1 ? "person" : "people"}? Each text uses 1 credit.`)) return;
        setBusy(true);
        const r = await sendOmniPulse({ event_type: event, contact_ids: picked, values });
        setBusy(false);
        if (!r.ok) return toast.error(r.error);
        toast.success(`Sent ${r.sent}${r.failed ? `, ${r.failed} failed` : ""}.`);
        if (r.skipped.length) toast.info(`Not sent: ${r.skipped.join("; ")}`);
        setPicked([]);
        await reload();
      }}>{busy ? "Sending…" : "Send texts"}</button>
    </div>
  );
}

// ---------------- Contacts ----------------

function Contacts({ data, reload }: { data: Data; reload: () => Promise<void> }) {
  const [paste, setPaste] = useState("");
  const [consent, setConsent] = useState<string>(CONSENT_SOURCES[0]);
  const [attested, setAttested] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const entries = paste.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
      const parts = l.split(/[,\t]/).map((x) => x.trim());
      return parts.length >= 2 ? { name: parts[0], phone: parts[1] } : { name: "", phone: parts[0] };
    });
    setBusy(true);
    const r = await addSmsContacts({ entries, consent_source: consent, attested });
    setBusy(false);
    if (!r.ok) return toast.error(r.error);
    toast.success(`Added ${r.added}${r.skipped ? `, ${r.skipped} already saved` : ""}.`);
    if (r.invalid.length) toast.info(`Skipped (no country code or not a number): ${r.invalid.join(", ")}`);
    setPaste(""); setAttested(false);
    await reload();
  };

  return (
    <div className="space-y-4">
      <div className={`${card} space-y-3`}>
        <label className={lbl}>One person per line: name, phone with country code (e.g. Ada Obi, +15551234567)</label>
        <textarea className={input} rows={4} value={paste} onChange={(e) => setPaste(e.target.value)} />
        <div>
          <label className={lbl}>How did they agree to receive texts?</label>
          <select className={input} value={consent} onChange={(e) => setConsent(e.target.value)}>
            {CONSENT_SOURCES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <label className="flex items-start gap-2 text-sm text-slate-700 dark:text-slate-200">
          <input type="checkbox" className="mt-1" checked={attested} onChange={(e) => setAttested(e.target.checked)} />
          <span>I confirm these people agreed to receive text messages from my business, and I'll stop texting anyone who opts out.</span>
        </label>
        <button className={btnPrimary} disabled={busy || !paste.trim() || !attested} onClick={submit}>Add contacts</button>
      </div>

      {data.contacts.map((c: any) => (
        <div key={c.id} className={`${card} flex items-center justify-between gap-3`}>
          <div className="min-w-0">
            <p className="font-medium text-slate-900 dark:text-white truncate">{c.name || "No name"} · {c.phone}</p>
            <p className="text-xs text-slate-500">{c.opted_out ? "Opted out. Won't be texted." : c.consent_source}</p>
          </div>
          <div className="flex gap-2">
            {!c.opted_out && <button className={btnGhost} onClick={async () => { const r = await optOutSmsContact(c.id); if (r.ok) { toast.success("Marked as opted out."); await reload(); } else toast.error(r.error); }}>Opt out</button>}
            <button className={btnGhost} onClick={async () => { if (!confirm("Delete this contact?")) return; const r = await deleteSmsContact(c.id); if (r.ok) { await reload(); } else toast.error(r.error); }}>Delete</button>
          </div>
        </div>
      ))}
    </div>
  );
}

// ---------------- Setup ----------------

function Setup({ data, reload }: { data: Data; reload: () => Promise<void> }) {
  const a = data.account;
  const [f, setF] = useState({ provider: a?.provider || "twilio", account_sid: "", auth_token: "", space_url: a?.space_url || "", from_number: a?.from_number || "" });
  const [testTo, setTestTo] = useState("");
  const [busy, setBusy] = useState(false);
  const sw = f.provider === "signalwire";

  return (
    <div className="space-y-4">
      <div className={`${card} space-y-3`}>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Texts are sent from your own number, so you control your sender and your costs. Create a free account with Twilio or SignalWire, get a number, then copy these details over.
          Businesses in the US also need to register their number with carriers (your provider walks you through it), or carriers may block the texts.
        </p>
        {a && <p className="text-sm text-green-700 dark:text-green-400">Connected: {a.provider} · {a.from_number} · ID {a.account_sid_hint}</p>}

        <div className="grid gap-3 sm:grid-cols-2">
          <div><label className={lbl}>Provider</label>
            <select className={input} value={f.provider} onChange={(e) => setF({ ...f, provider: e.target.value as any })}>
              <option value="twilio">Twilio</option><option value="signalwire">SignalWire</option>
            </select></div>
          <div><label className={lbl}>{sw ? "Project ID" : "Account SID"}</label>
            <input className={input} value={f.account_sid} onChange={(e) => setF({ ...f, account_sid: e.target.value })} placeholder={a ? "Enter again to change" : ""} /></div>
          <div><label className={lbl}>Auth token {a ? "(leave blank to keep the saved one)" : ""}</label>
            <input className={input} type="password" autoComplete="off" value={f.auth_token} onChange={(e) => setF({ ...f, auth_token: e.target.value })} /></div>
          {sw && <div><label className={lbl}>Space (like yourname.signalwire.com)</label>
            <input className={input} value={f.space_url} onChange={(e) => setF({ ...f, space_url: e.target.value })} /></div>}
          <div><label className={lbl}>Your sending number (with country code)</label>
            <input className={input} value={f.from_number} onChange={(e) => setF({ ...f, from_number: e.target.value })} placeholder="+15551234567" /></div>
        </div>
        <div className="flex gap-2">
          <button className={btnPrimary} disabled={busy} onClick={async () => {
            setBusy(true);
            const r = await saveSmsAccount(f);
            setBusy(false);
            if (r.ok) { toast.success("Connected and verified."); setF({ ...f, auth_token: "" }); await reload(); } else toast.error(r.error);
          }}>{busy ? "Checking…" : "Save and verify"}</button>
          {a && <button className={btnGhost} onClick={async () => { if (!confirm("Disconnect your SMS account?")) return; const r = await removeSmsAccount(); if (r.ok) { toast.success("Disconnected."); await reload(); } else toast.error(r.error); }}>Disconnect</button>}
        </div>
      </div>

      {a?.verified && (
        <div className={`${card} space-y-2`}>
          <label className={lbl}>Send yourself a test text</label>
          <div className="flex gap-2">
            <input className={input} value={testTo} onChange={(e) => setTestTo(e.target.value)} placeholder="Your number, like +15551234567" />
            <button className={btnGhost} onClick={async () => { const r = await sendTestSms(testTo); if (r.ok) toast.success("Test text sent."); else toast.error(r.error); }}>Send test</button>
          </div>
        </div>
      )}
    </div>
  );
}
