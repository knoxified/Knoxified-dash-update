"use client";

import { useState } from "react";
import { submitRating, submitFeedback, trackPublicClick } from "@/lib/actions/proofpulse-public";
import { LOW_RATING_MAX } from "@/lib/proofpulse";

type L = { key: string; label: string; url: string };

export default function ReviewClient({ token, business, firstName, initialRating, links }: { token: string; business: string; firstName: string; initialRating: number | null; links: L[] }) {
  const [rating, setRating] = useState<number | null>(initialRating);
  const [hover, setHover] = useState(0);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState("");
  const [sent, setSent] = useState(false);
  const low = rating != null && rating <= LOW_RATING_MAX;

  async function pick(n: number) {
    if (busy) return;
    setBusy(true);
    const r = await submitRating(token, n);
    setBusy(false);
    if (r.ok) setRating(n);
  }
  async function sendFeedback() {
    if (!text.trim() || busy) return;
    setBusy(true);
    const r = await submitFeedback(token, text);
    setBusy(false);
    if (r.ok) setSent(true);
  }

  return (
    <main className="min-h-screen bg-slate-100 px-4 py-10 text-slate-900">
      <div className="mx-auto max-w-md rounded-xl bg-white p-6 shadow-sm">
        <h1 className="text-xl font-semibold">{firstName ? `Hi ${firstName}, h` : "H"}ow was your visit with {business}?</h1>
        <div className="mt-4 flex justify-center gap-1" onMouseLeave={() => setHover(0)}>
          {[1, 2, 3, 4, 5].map((n) => (
            <button key={n} aria-label={`${n} star${n > 1 ? "s" : ""}`} onClick={() => pick(n)} onMouseEnter={() => setHover(n)}
              className={`text-4xl leading-none transition ${n <= (hover || rating || 0) ? "text-amber-400" : "text-slate-300"}`}>★</button>
          ))}
        </div>

        {rating != null && (
          <div className="mt-6 space-y-5">
            {links.length > 0 && (
              <div>
                <p className="text-sm text-slate-600">Thank you! Your honest review helps other customers find the right business.</p>
                <div className="mt-3 space-y-2">
                  {links.map((l) => (
                    <a key={l.key} href={l.url} target="_blank" rel="noreferrer" onClick={() => { trackPublicClick(token, l.key); }}
                      className="block rounded-lg bg-blue-600 py-2.5 text-center text-sm font-semibold text-white">{l.label}</a>
                  ))}
                </div>
              </div>
            )}
            {links.length === 0 && <p className="text-sm text-slate-600">Thank you for your feedback!</p>}

            {low && (
              <div className="rounded-lg border border-slate-200 p-4">
                {sent ? (
                  <p className="text-sm text-slate-700">Thank you. {business} has your message and will be in touch if you shared your details.</p>
                ) : (
                  <>
                    <p className="text-sm font-medium">We're sorry we missed the mark.</p>
                    <p className="mt-1 text-sm text-slate-600">If you'd like, tell us what happened so we can make it right. This goes privately to {business}. It's optional, and you can still leave a public review above.</p>
                    <textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} rows={4}
                      className="mt-3 w-full rounded-lg border border-slate-300 p-2 text-sm" placeholder="What went wrong?" />
                    <button onClick={sendFeedback} disabled={busy || !text.trim()}
                      className="mt-2 w-full rounded-lg border border-slate-300 py-2 text-sm font-semibold disabled:opacity-50">Send privately</button>
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </main>
  );
}
