"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { getSignSyncData } from "@/lib/actions/signsync-actions";
import { card } from "@/components/automation-ui";

type Data = Awaited<ReturnType<typeof getSignSyncData>>;

export default function SignSyncBoard() {
  const [d, setD] = useState<Data | null>(null);
  useEffect(() => { getSignSyncData().then(setD).catch(() => toast.error("Could not load SignSync.")); }, []);
  if (!d) return <div className="animate-pulse bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-white/5 rounded-xl h-64 w-full" />;
  const ready = d.catalogReady && d.enabled && d.paid;

  return (
    <div className="space-y-4">
      {!d.catalogReady && <div className={`${card} text-sm`}>SignSync isn&apos;t available on your account yet.</div>}
      {d.catalogReady && !d.paid && <div className={`${card} text-sm`}>SignSync is available on paid plans. <Link href="/billing" className="underline">See plans</Link>.</div>}
      {d.catalogReady && d.paid && !d.enabled && <div className={`${card} text-sm`}>SignSync is off. Turn it on from the <Link href="/automations" className="underline">Automations</Link> page.</div>}
      {ready && (
        <div className={`${card} text-sm text-slate-600 dark:text-slate-300`}>
          Send a document from <Link href="/automations/docuflow" className="underline">DocuFlow</Link> with &quot;Ask for a signature&quot; ticked. The client opens the link, types their name and signs.
          You get an email, and each signature is stored with the time, IP address and a fingerprint of the exact text signed. Each signature request uses {d.creditCost} credit.
          Typed-name signatures suit most business agreements, but some documents (for example wills or property deeds) legally need other formats. Check with a lawyer if unsure.
        </div>
      )}

      <div className="grid grid-cols-3 gap-3">
        {[["Signed", d.stats.signed], ["Awaiting signature", d.stats.awaiting], ["Link expired", d.stats.expired]].map(([k, v]) => (
          <div key={String(k)} className={card}><p className="text-xs text-slate-500">{k}</p><p className="text-xl font-semibold">{v}</p></div>
        ))}
      </div>

      {d.awaiting.length > 0 && (
        <div className={card}>
          <h3 className="mb-2 text-sm font-semibold">Waiting for a signature</h3>
          <ul className="divide-y divide-slate-200 dark:divide-white/10 text-sm">
            {d.awaiting.map((x: any) => (
              <li key={x.id} className="py-2">{x.title} <span className="text-slate-500">· {x.recipient_name || x.recipient_email || "No recipient"}{x.sign_expires_at && Date.parse(x.sign_expires_at) < Date.now() ? " · link expired, resend from DocuFlow" : ""}</span></li>
            ))}
          </ul>
        </div>
      )}

      <div className={card}>
        <h3 className="mb-2 text-sm font-semibold">Signed documents</h3>
        {d.signed.length === 0 ? <p className="text-sm text-slate-500">Nothing signed yet.</p> : (
          <ul className="divide-y divide-slate-200 dark:divide-white/10 text-sm">
            {d.signed.map((x: any) => (
              <li key={x.id} className="py-2">
                <p>{x.token ? <a className="underline" href={`/doc/${x.token}`} target="_blank" rel="noreferrer">{x.title}</a> : x.title} <span className="text-slate-500">· signed by {x.signer_name}</span></p>
                <p className="text-xs text-slate-500">{new Date(x.signed_at).toLocaleString()} · IP {x.ip_address || "unknown"} · fingerprint {String(x.doc_hash).slice(0, 16)}…</p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
