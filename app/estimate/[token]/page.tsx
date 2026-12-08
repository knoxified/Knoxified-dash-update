import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { supabaseAdmin } from "@/lib/supabase/server";
import { DEFAULT_DISCLAIMER, durationText, money } from "@/lib/estimate";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your estimate", robots: { index: false, follow: false } };
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function PublicEstimatePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!UUID_RE.test(token)) notFound();
  const { data: e } = await supabaseAdmin.from("estimates").select("user_id, name, job_type, dimensions, materials, low, high, currency, days_low, days_high, status, created_at").eq("public_token", token).maybeSingle();
  if (!e || e.status === "needs_quote" || e.low == null || e.high == null) notFound();
  const [{ data: cfg }, { data: s }] = await Promise.all([
    supabaseAdmin.from("agent_configs").select("organization_name, business_phone").eq("user_id", e.user_id).maybeSingle(),
    supabaseAdmin.from("estimate_settings").select("disclaimer").eq("user_id", e.user_id).maybeSingle(),
  ]);
  const business = cfg?.organization_name && cfg.organization_name !== "My Business" ? cfg.organization_name : "";
  return (
    <main className="min-h-screen bg-slate-100 px-4 py-8 text-slate-900">
      <div className="mx-auto max-w-xl rounded-xl bg-white p-6 shadow-sm">
        <p className="text-xs uppercase tracking-wide text-slate-500">{business ? `${business} · ` : ""}Preliminary estimate</p>
        <h1 className="mt-1 text-xl font-semibold">{e.job_type}</h1>
        <p className="mt-4 text-3xl font-bold">{money(e.low, e.currency)} <span className="text-slate-400">to</span> {money(e.high, e.currency)}</p>
        <dl className="mt-5 space-y-1 text-sm text-slate-600">
          {e.name && <div className="flex justify-between"><dt>Prepared for</dt><dd className="font-medium text-slate-900">{e.name}</dd></div>}
          {e.dimensions != null && <div className="flex justify-between"><dt>Size</dt><dd className="font-medium text-slate-900">{Number(e.dimensions)}</dd></div>}
          {durationText(e.days_low, e.days_high) && <div className="flex justify-between"><dt>Typical time</dt><dd className="font-medium text-slate-900">{durationText(e.days_low, e.days_high)}</dd></div>}
          {e.materials && <div className="flex justify-between"><dt>Materials</dt><dd className="font-medium text-slate-900">{e.materials}</dd></div>}
          <div className="flex justify-between"><dt>Date</dt><dd className="font-medium text-slate-900">{new Date(e.created_at).toLocaleDateString()}</dd></div>
        </dl>
        <p className="mt-5 rounded-lg bg-slate-50 p-3 text-xs text-slate-500">{s?.disclaimer || DEFAULT_DISCLAIMER}</p>
        {cfg?.business_phone && <p className="mt-4 text-sm text-slate-600">Questions? Call {cfg.business_phone}.</p>}
      </div>
    </main>
  );
}
