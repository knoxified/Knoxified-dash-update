"use server";

import { createClient, supabaseAdmin } from "@/lib/supabase/server";
import { geocode } from "@/lib/routemaster-engine";
import { planRoute, type PlanOk, type PlanErr } from "@/lib/routemaster-core";
import { isPaidUser } from "@/lib/plan-access";
import { ROUTE_KEY } from "@/lib/routemaster";

type Result = { ok: true } | { ok: false; error: string };

async function requireUser() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");
  return { supabase, user };
}

export async function getRouteMasterData() {
  const { supabase, user } = await requireUser();
  const [settingsR, catalogR, routesR, paid] = await Promise.all([
    supabase.from("routemaster_settings").select("start_address, start_display").eq("user_id", user.id).maybeSingle(),
    supabase.from("automation_catalog").select("id, credit_cost").eq("key", ROUTE_KEY).maybeSingle(),
    supabase.from("routemaster_routes").select("id, public_token, source, priority, return_to_start, stops, total_distance_m, total_duration_s, created_at")
      .eq("user_id", user.id).order("created_at", { ascending: false }).limit(15),
    isPaidUser(user.id),
  ]);
  let enabled = false;
  if (catalogR.data?.id) {
    const { data: ua } = await supabase.from("user_automations").select("is_enabled").eq("user_id", user.id).eq("automation_id", catalogR.data.id).maybeSingle();
    enabled = !!ua?.is_enabled;
  }
  return {
    catalogReady: !!catalogR.data,
    creditCost: catalogR.data?.credit_cost ?? 1,
    enabled, paid,
    startAddress: (settingsR.data?.start_address as string | null) ?? "",
    startDisplay: (settingsR.data?.start_display as string | null) ?? "",
    routes: (routesR.data ?? []) as any[],
    appUrl: process.env.APP_URL || "https://dashboard.knoxified.org",
  };
}

export async function saveRouteMasterStart(address: string): Promise<Result & { display?: string }> {
  const { user } = await requireUser();
  const a = (address || "").trim().slice(0, 200);
  if (!a) {
    const { error } = await supabaseAdmin.from("routemaster_settings").upsert({ user_id: user.id, start_address: null, start_lat: null, start_lng: null, start_display: null, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
    return error ? { ok: false, error: "Couldn't save." } : { ok: true };
  }
  const g = await geocode(a);
  if (!g) return { ok: false, error: "We couldn't find that address. Add the city or country and try again." };
  const { error } = await supabaseAdmin.from("routemaster_settings").upsert(
    { user_id: user.id, start_address: a, start_lat: g.lat, start_lng: g.lng, start_display: g.display, updated_at: new Date().toISOString() },
    { onConflict: "user_id" },
  );
  if (error) return { ok: false, error: "Couldn't save." };
  return { ok: true, display: g.display };
}

export async function planRouteManual(input: { start_address: string; stops: string; return_to_start: boolean; priority: string }): Promise<PlanOk | PlanErr> {
  const { user } = await requireUser();
  return planRoute({
    user_id: user.id,
    start_address: input.start_address || null,
    stops: String(input.stops || "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
    return_to_start: !!input.return_to_start,
    priority: input.priority,
    source: "dashboard",
  });
}
