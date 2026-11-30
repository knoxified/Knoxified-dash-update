import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";
import { isPaidUser } from "@/lib/plan-access";
import { checkCredits } from "@/lib/automation-billing";
import { geocode, optimize } from "@/lib/routemaster-engine";
import {
  ROUTE_KEY, MAX_STOPS, MAX_ROUTES_PER_CALL, PRIORITIES, fmtDuration, fmtDistance,
  type RoutePoint, type RouteStop, type Priority,
} from "@/lib/routemaster";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type PlanInput = {
  user_id: string;
  call_id?: string | null;
  start_address?: string | null;
  stops: string[];
  return_to_start?: boolean;
  priority?: string;
  source: "voice" | "dashboard";
};

export type PlanOk = {
  ok: true; token: string; link: string; priority: Priority; return_to_start: boolean;
  start: RoutePoint; stops: RouteStop[]; total_distance_m: number; total_duration_s: number;
  spoken: string; warnings: string[];
};
export type PlanErr = { ok: false; error: string; message: string; failed?: string[] };

const fail = (error: string, message: string, failed?: string[]): PlanErr => ({ ok: false, error, message, ...(failed ? { failed } : {}) });

export async function planRoute(p: PlanInput): Promise<PlanOk | PlanErr> {
  if (!UUID_RE.test(p.user_id)) return fail("bad_input", "Invalid account.");
  const stopsIn = (p.stops || []).map((s) => String(s || "").trim()).filter(Boolean);
  const stopList = stopsIn.filter((s, i) => stopsIn.findIndex((x) => x.toLowerCase() === s.toLowerCase()) === i);
  if (stopList.length < 1) return fail("no_stops", "Add at least one stop.");
  if (stopList.length > MAX_STOPS) return fail("too_many_stops", `RouteMaster plans up to ${MAX_STOPS} stops at a time.`);
  const priority = (PRIORITIES as readonly string[]).includes(p.priority || "") ? (p.priority as Priority) : "Standard";

  if (!(await isPaidUser(p.user_id))) return fail("not_paid", "RouteMaster is available on paid plans.");

  const { data: catalog } = await supabaseAdmin.from("automation_catalog").select("id, credit_cost").eq("key", ROUTE_KEY).eq("is_active", true).maybeSingle();
  if (!catalog) return fail("no_catalog", "RouteMaster isn't set up yet.");
  const { data: ua } = await supabaseAdmin.from("user_automations").select("is_enabled").eq("user_id", p.user_id).eq("automation_id", catalog.id).maybeSingle();
  if (!ua?.is_enabled) return fail("automation_off", "RouteMaster is switched off.");

  if (p.call_id) {
    const { count } = await supabaseAdmin.from("routemaster_routes").select("id", { count: "exact", head: true }).eq("user_id", p.user_id).eq("call_id", p.call_id);
    if ((count ?? 0) >= MAX_ROUTES_PER_CALL) return fail("call_limit", "Route limit reached for this call.");
  }

  // Start: what was given, else the business base address saved in the board.
  const { data: settings } = await supabaseAdmin.from("routemaster_settings").select("start_address, start_lat, start_lng, start_display").eq("user_id", p.user_id).maybeSingle();
  let start: RoutePoint | null = null;
  const given = (p.start_address || "").trim();
  if (given) {
    const g = await geocode(given);
    if (!g) return fail("address_not_found", "Couldn't find the starting address.", [given]);
    start = { label: "Start", address: g.display, lat: g.lat, lng: g.lng };
  } else if (settings?.start_lat != null && settings?.start_lng != null) {
    start = { label: "Start", address: settings.start_display || settings.start_address || "Base", lat: settings.start_lat, lng: settings.start_lng };
  }
  if (!start) return fail("need_start", "A starting address is needed.");

  const credits = await checkCredits(p.user_id, catalog.credit_cost ?? 0);
  if (!credits.ok) return fail("no_credits", "Not enough automation credits.");

  const geos = await Promise.all(stopList.map((s) => geocode(s, start)));
  const missing = stopList.filter((_, i) => !geos[i]);
  if (missing.length) return fail("address_not_found", "Couldn't find some addresses.", missing);
  const points: RoutePoint[] = stopList.map((s, i) => ({ label: s, address: geos[i]!.display, lat: geos[i]!.lat, lng: geos[i]!.lng }));

  const result = await optimize(start, points, !!p.return_to_start);
  if (!result) return fail("routing_failed", "The routing service didn't answer. Try again in a moment.");

  const { data: row, error } = await supabaseAdmin.from("routemaster_routes").insert({
    user_id: p.user_id, call_id: p.call_id || null, source: p.source, priority, return_to_start: !!p.return_to_start,
    start, stops: result.stops, total_distance_m: result.total_distance_m, total_duration_s: result.total_duration_s,
  }).select("id, public_token").single();
  if (error || !row) { console.error("RouteMaster save failed:", error); return fail("save_failed", "The route couldn't be saved."); }

  const { error: runErr } = await supabaseAdmin.from("automation_runs").insert({
    user_id: p.user_id, automation_id: catalog.id, automation_key: ROUTE_KEY, run_units: 1, status: "completed",
    input_data: { route_id: row.id, stops: stopList.length, source: p.source }, output_data: { total_duration_s: result.total_duration_s },
    completed_at: new Date().toISOString(), idempotency_key: `route:${row.id}`,
  });
  if (runErr) console.error("RouteMaster billing insert failed:", runErr);

  const warnings = result.stops.filter((s) => s.far).map((s) => `"${s.label}" is very far from the start. Check the address.`);
  const spoken =
    result.stops.map((s, i) => `Stop ${i + 1}: ${s.label}, about ${fmtDuration(s.leg_duration_s)} from the previous point`).join(". ") +
    `. Total driving time about ${fmtDuration(result.total_duration_s)}, ${fmtDistance(result.total_distance_m)}${p.return_to_start ? ", including the way back to the start" : ""}.`;

  return {
    ok: true, token: row.public_token, link: `${process.env.APP_URL || "https://dashboard.knoxified.org"}/trip/${row.public_token}`,
    priority, return_to_start: !!p.return_to_start, start, stops: result.stops,
    total_distance_m: result.total_distance_m, total_duration_s: result.total_duration_s, spoken, warnings,
  };
}
