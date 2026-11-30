import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { supabaseAdmin } from "@/lib/supabase/server";
import { fmtDuration, fmtDistance, mapsLink, type RoutePoint, type RouteStop } from "@/lib/routemaster";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Route", robots: { index: false, follow: false } };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function PublicRoutePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!UUID_RE.test(token)) notFound();

  const { data: r } = await supabaseAdmin
    .from("routemaster_routes")
    .select("user_id, priority, return_to_start, start, stops, total_distance_m, total_duration_s, created_at")
    .eq("public_token", token)
    .maybeSingle();
  if (!r) notFound();

  const { data: cfg } = await supabaseAdmin.from("agent_configs").select("organization_name").eq("user_id", r.user_id).maybeSingle();
  const business = cfg?.organization_name && cfg.organization_name !== "My Business" ? cfg.organization_name : "";

  const start = r.start as RoutePoint;
  const stops = r.stops as RouteStop[];

  return (
    <main className="min-h-screen bg-slate-100 px-4 py-8 text-slate-900">
      <div className="mx-auto max-w-xl rounded-xl bg-white p-6 shadow-sm">
        <p className="text-xs uppercase tracking-wide text-slate-500">{business ? `${business} · ` : ""}{r.priority} route</p>
        <h1 className="mt-1 text-xl font-semibold">{stops.length} {stops.length === 1 ? "stop" : "stops"} · {fmtDuration(r.total_duration_s)}</h1>
        <p className="text-sm text-slate-500">{fmtDistance(r.total_distance_m)}{r.return_to_start ? " · returns to start" : ""}</p>

        <ol className="mt-5 space-y-3">
          <li className="flex gap-3 text-sm">
            <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-900 text-xs text-white">S</span>
            <div><p className="font-medium">Start</p><p className="text-slate-600">{start.address}</p></div>
          </li>
          {stops.map((s, i) => (
            <li key={i} className="flex gap-3 text-sm">
              <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-blue-600 text-xs text-white">{i + 1}</span>
              <div>
                <p className="font-medium">{s.label}</p>
                <p className="text-slate-600">{s.address}</p>
                <p className="text-xs text-slate-500">{fmtDuration(s.leg_duration_s)} · {fmtDistance(s.leg_distance_m)} from the previous point</p>
              </div>
            </li>
          ))}
        </ol>

        <a href={mapsLink(start, stops, !!r.return_to_start)} target="_blank" rel="noreferrer"
           className="mt-6 block rounded-lg bg-blue-600 py-2.5 text-center text-sm font-semibold text-white">
          Open in Google Maps
        </a>
        <p className="mt-3 text-xs text-slate-400">Times are typical driving times and don't include live traffic.</p>
      </div>
    </main>
  );
}
