import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { supabaseAdmin } from "@/lib/supabase/server";
import { jobByToken } from "@/lib/statusync-core";
import { JOB_STATUSES, STATUS_LABEL, phraseFor, type JobStatus } from "@/lib/statusync";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Live status", robots: { index: false, follow: false } };
const STEPS: JobStatus[] = ["scheduled", "dispatched", "arriving", "delivered"];

export default async function TrackPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const j = await jobByToken(token);
  if (!j) notFound();
  const { data: cfg } = await supabaseAdmin.from("agent_configs").select("organization_name, business_phone").eq("user_id", j.user_id).maybeSingle();
  const business = cfg?.organization_name && cfg.organization_name !== "My Business" ? cfg.organization_name : "";
  const status = (JOB_STATUSES as readonly string[]).includes(j.status) ? (j.status as JobStatus) : "scheduled";
  const at = STEPS.indexOf(status);
  return (
    <main className="min-h-screen bg-slate-100 px-4 py-8 text-slate-900">
      <div className="mx-auto max-w-xl rounded-xl bg-white p-6 shadow-sm">
        <p className="text-xs uppercase tracking-wide text-slate-500">{business ? `${business} · ` : ""}Live status</p>
        <h1 className="mt-1 text-xl font-semibold">{j.ref || "Your service"}</h1>
        <p className="mt-1 text-sm text-slate-600">{status === "cancelled" ? "This job was cancelled." : `This ${j.ref ? "job" : "service"} ${phraseFor(status, j.eta_at)}.`}</p>
        {status !== "cancelled" && (
          <ol className="mt-5 space-y-3">
            {STEPS.map((s, i) => (
              <li key={s} className="flex items-center gap-3 text-sm">
                <span className={`flex h-6 w-6 items-center justify-center rounded-full text-xs ${i <= at ? "bg-slate-900 text-white" : "bg-slate-200 text-slate-500"}`}>{i < at ? "✓" : i + 1}</span>
                <span className={i === at ? "font-semibold" : i < at ? "text-slate-700" : "text-slate-400"}>{STATUS_LABEL[s]}</span>
              </li>
            ))}
          </ol>
        )}
        {j.address && <p className="mt-5 text-sm text-slate-600">{j.address}</p>}
        {j.note && <p className="mt-3 rounded-lg bg-slate-50 p-3 text-sm text-slate-600">{j.note}</p>}
        <p className="mt-5 text-xs text-slate-400">Updated {new Date(j.updated_at).toLocaleString()}. Refresh the page for the latest.</p>
        {cfg?.business_phone && <p className="mt-3 text-sm text-slate-600">Questions? Call {cfg.business_phone}.</p>}
      </div>
    </main>
  );
}
