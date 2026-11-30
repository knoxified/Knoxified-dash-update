import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";
import { haversineKm, type RoutePoint, type RouteStop } from "@/lib/routemaster";

// Open-source stack, no API keys: Photon + Nominatim (OpenStreetMap) to find addresses,
// OSRM to order the stops and measure the legs. Every base URL can be overridden with an
// env var, so moving to a self-hosted server later is a settings change, not a rewrite.
// Times are typical driving times. There is no live traffic.
const PHOTON = (process.env.GEOCODER_PHOTON_URL || "https://photon.komoot.io").replace(/\/$/, "");
const NOMINATIM = (process.env.GEOCODER_NOMINATIM_URL || "https://nominatim.openstreetmap.org").replace(/\/$/, "");
const OSRM = (process.env.OSRM_URL || "https://router.project-osrm.org").replace(/\/$/, "");
const UA = `Knoxified-RouteMaster/1.0 (${process.env.ROUTEMASTER_CONTACT || "support@knoxified.org"})`;
const FAR_KM = 250;

type Bias = { lat: number; lng: number } | null;
export type Geo = { lat: number; lng: number; display: string };

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

async function getJson(url: string): Promise<any | null> {
  try {
    const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(7000) });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function photon(q: string, bias: Bias): Promise<Geo | null> {
  const b = bias ? `&lat=${bias.lat}&lon=${bias.lng}` : "";
  const j = await getJson(`${PHOTON}/api/?q=${encodeURIComponent(q)}&limit=1${b}`);
  const f = j?.features?.[0];
  const c = f?.geometry?.coordinates;
  if (!f || !Array.isArray(c)) return null;
  const p = f.properties || {};
  const street = [p.housenumber, p.street].filter(Boolean).join(" ");
  const display = [p.name !== p.street ? p.name : null, street, p.city || p.town || p.village, p.state, p.country].filter(Boolean).join(", ");
  return { lat: Number(c[1]), lng: Number(c[0]), display: display || q };
}

// Nominatim's policy is one request per second, so fallback lookups are queued.
let nominatimChain: Promise<unknown> = Promise.resolve();
function nominatim(q: string): Promise<Geo | null> {
  const run = nominatimChain.then(async () => {
    const j = await getJson(`${NOMINATIM}/search?q=${encodeURIComponent(q)}&format=jsonv2&limit=1`);
    await new Promise((r) => setTimeout(r, 1100));
    const r = Array.isArray(j) ? j[0] : null;
    return r ? ({ lat: Number(r.lat), lng: Number(r.lon), display: String(r.display_name || q) } as Geo) : null;
  });
  nominatimChain = run.catch(() => null);
  return run;
}

export async function geocode(address: string, bias: Bias = null): Promise<Geo | null> {
  const q = address.trim().slice(0, 200);
  if (q.length < 3) return null;
  const key = bias ? `${norm(q)}|${bias.lat.toFixed(1)},${bias.lng.toFixed(1)}` : norm(q);

  const { data: hit } = await supabaseAdmin.from("geocode_cache").select("lat, lng, display_name").eq("cache_key", key).maybeSingle();
  if (hit) return { lat: hit.lat, lng: hit.lng, display: hit.display_name || q };

  const found = (await photon(q, bias)) || (await nominatim(q));
  if (!found || !Number.isFinite(found.lat) || !Number.isFinite(found.lng)) return null;
  await supabaseAdmin.from("geocode_cache").upsert({ cache_key: key, lat: found.lat, lng: found.lng, display_name: found.display }, { onConflict: "cache_key" });
  return found;
}

export type Optimized = {
  stops: RouteStop[];
  total_distance_m: number;
  total_duration_s: number;
  return_leg: { distance_m: number; duration_s: number } | null;
};

// start + stops in, stops out in the best driving order (start stays first).
export async function optimize(start: RoutePoint, stops: RoutePoint[], returnToStart: boolean): Promise<Optimized | null> {
  const pts = [start, ...stops];
  const coords = pts.map((p) => `${p.lng},${p.lat}`).join(";");
  const opts = returnToStart ? "roundtrip=true&source=first&destination=last" : "roundtrip=false&source=first&destination=any";
  const j = await getJson(`${OSRM}/trip/v1/driving/${coords}?${opts}&overview=false&steps=false`);
  const trip = j?.trips?.[0];
  if (!j || j.code !== "Ok" || !trip || !Array.isArray(j.waypoints) || j.waypoints.length !== pts.length) return null;

  // waypoints[i].waypoint_index is where input point i lands in the optimized trip.
  const order = pts.map((_, i) => ({ i, pos: j.waypoints[i].waypoint_index as number })).sort((a, b) => a.pos - b.pos);
  const legs: { distance: number; duration: number }[] = trip.legs || [];
  const out: RouteStop[] = [];
  let eta = 0;
  for (let p = 1; p < order.length; p++) {
    const leg = legs[p - 1];
    if (!leg) return null;
    eta += leg.duration;
    const base = pts[order[p].i];
    out.push({
      ...base,
      leg_distance_m: Math.round(leg.distance),
      leg_duration_s: Math.round(leg.duration),
      eta_offset_s: Math.round(eta),
      far: haversineKm(start, base) > FAR_KM,
    });
  }
  const ret = returnToStart && legs[order.length - 1] ? { distance_m: Math.round(legs[order.length - 1].distance), duration_s: Math.round(legs[order.length - 1].duration) } : null;
  return { stops: out, total_distance_m: Math.round(trip.distance), total_duration_s: Math.round(trip.duration), return_leg: ret };
}
