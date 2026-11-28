"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { getOmniPulseData, saveOmniPulseSettings } from "@/lib/actions/omnipulse-actions";
import { DEFAULT_BODIES, TRIGGERS, TRIGGER_INFO, type Trigger } from "@/lib/omnipulse";

type Data = Awaited<ReturnType<typeof getOmniPulseData>>;

const card = "bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-white/5 rounded-xl p-4";
const input = "w-full rounded-lg border border-slate-300 dark:border-white/10 bg-transparent px-3 py-2 text-sm text-slate-900 dark:text-white";
const btn = "rounded-lg px-3 py-2 text-sm font-medium transition-colors disabled:opacity-50";
const btnPrimary = `${btn} bg-blue-600 text-white hover:bg-blue-500`;
const btnGhost = `${btn} border border-slate-300 dark:border-white/10 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/5`;

export default function OmniPulseBoard() {
  const [data, setData] = useState<Data | null>(null);
  const [t, setT] = useState<Record<Trigger, { enabled: boolean; body: string }> | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await getOmniPulseData();
      setData(d); setT(d.triggers);
    } catch { toast.error("Could not load OmniPulse."); }
  }, []);
  useEffect(() => { load(); }, [load]);

  if (!data || !t) return <div className="animate-pulse bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-white/5 rounded-xl h-64 w-full" />;

  return (
    <div className="space-y-4">
      {!data.catalogReady && <div className={`${card} text-sm`}>OmniPulse isn't available on your account yet.</div>}
      {data.catalogReady && !data.enabled && (
        <div className={`${card} text-sm`}>OmniPulse is off. Turn it on from the <Link href="/automations" className="underline">Automations</Link> page and it starts working on its own.</div>
      )}
      {!data.number && (
        <div className={`${card} text-sm`}>
          OmniPulse texts from your own Knoxified phone number. You don't have one yet, so nothing will be sent. Get one from <Link href="/integrations" className="underline">Integrations</Link>.
        </div>
      )}
      {data.number && (
        <div className={`${card} text-sm text-slate-600 dark:text-slate-300`}>
          Texts are sent automatically from <span className="font-medium text-slate-900 dark:text-white">{data.number}</span> after your calls. Each text uses {data.creditCost} credit. {data.optOuts > 0 ? `${data.optOuts} ${data.optOuts === 1 ? "person has" : "people have"} opted out and won't be texted.` : "Anyone who replies STOP is never texted again."}
        </div>
      )}

      {TRIGGERS.map((k) => (
        <div key={k} className={`${card} space-y-2`}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="font-medium text-slate-900 dark:text-white">{TRIGGER_INFO[k].label}</p>
              <p className="text-sm text-slate-500 dark:text-[#888]">{TRIGGER_INFO[k].help}</p>
            </div>
            <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200 shrink-0">
              <input type="checkbox" checked={t[k].enabled} onChange={(e) => setT({ ...t, [k]: { ...t[k], enabled: e.target.checked } })} />
              On
            </label>
          </div>
          <textarea className={input} rows={3} value={t[k].body} onChange={(e) => setT({ ...t, [k]: { ...t[k], body: e.target.value } })} />
          <div className="flex items-center justify-between">
            <p className="text-xs text-slate-500">Use {"{{name}}"} for the caller's first name and {"{{business_name}}"} for your business.</p>
            <button className={btnGhost} onClick={() => setT({ ...t, [k]: { ...t[k], body: DEFAULT_BODIES[k] } })}>Reset</button>
          </div>
        </div>
      ))}

      <button className={btnPrimary} disabled={saving} onClick={async () => {
        setSaving(true);
        const r = await saveOmniPulseSettings(t);
        setSaving(false);
        if (r.ok) { toast.success("Saved."); await load(); } else toast.error(r.error);
      }}>Save</button>

      <div className="space-y-3 pt-2">
        <p className="text-sm font-medium text-slate-900 dark:text-white">Recent texts</p>
        {data.messages.length === 0 && <div className={`${card} text-sm text-slate-500`}>Nothing sent yet. Texts appear here after your calls.</div>}
        {data.messages.map((m: any) => (
          <div key={m.id} className={card}>
            <p className="text-xs text-slate-500">{m.to_number} · {new Date(m.created_at).toLocaleString()}</p>
            <p className="mt-1 text-sm text-slate-900 dark:text-white">{m.body}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
