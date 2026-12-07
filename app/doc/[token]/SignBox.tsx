"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { signDocument } from "@/lib/actions/signsync-public";
import { SIGN_CONSENT } from "@/lib/signsync";

export default function SignBox({ token, defaultName, expiresAt }: { token: string; defaultName: string; expiresAt: string | null }) {
  const router = useRouter();
  const [name, setName] = useState(defaultName);
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function sign() {
    setBusy(true); setErr("");
    const r = await signDocument(token, name, agree);
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    router.refresh();
  }

  return (
    <div className="mt-8 rounded-xl border border-slate-300 bg-slate-50 p-5 print:hidden">
      <h2 className="text-base font-semibold">Sign this document</h2>
      <p className="mt-1 text-sm text-slate-600">Read the document above, then type your full name to sign it.</p>
      <label className="mt-4 block text-sm font-medium" htmlFor="signer">Full name</label>
      <input id="signer" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} autoComplete="name"
        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base" />
      {name.trim().length > 1 && <p className="mt-3 rounded-lg bg-white px-3 py-2 text-2xl italic text-slate-700" style={{ fontFamily: "cursive" }}>{name}</p>}
      <label className="mt-4 flex items-start gap-2 text-sm text-slate-700">
        <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-1" />
        <span>{SIGN_CONSENT}</span>
      </label>
      <p className="mt-2 text-xs text-slate-500">We record the time, your IP address and browser with your signature.{expiresAt ? ` This link works until ${new Date(expiresAt).toLocaleDateString()}.` : ""}</p>
      {err && <p className="mt-3 text-sm text-red-600">{err}</p>}
      <button onClick={sign} disabled={busy || !agree || name.trim().length < 2}
        className="mt-4 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-40">{busy ? "Signing…" : "Sign document"}</button>
    </div>
  );
}
