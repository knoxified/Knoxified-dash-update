// Shared (client + server) RouteMaster helpers. No server-only imports here.

export const ROUTE_KEY = "route_plan";
export const PRIORITIES = ["Standard", "Express", "Overnight"] as const;
export type Priority = (typeof PRIORITIES)[number];
export const MAX_STOPS = 8;
export const MAX_ROUTES_PER_CALL = 2;

export type RoutePoint = { label: string; address: string; lat: number; lng: number };
export type RouteStop = RoutePoint & {
  leg_distance_m: number;
  leg_duration_s: number;
  eta_offset_s: number; // driving time from the start to this stop, no waiting time included
  far?: boolean;
};

export function fmtDuration(s: number): string {
  const m = Math.max(1, Math.round(s / 60));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}

export function fmtDistance(m: number): string {
  const km = m / 1000;
  const mi = km * 0.621371;
  return `${km < 10 ? km.toFixed(1) : Math.round(km)} km (${mi < 10 ? mi.toFixed(1) : Math.round(mi)} mi)`;
}

export function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

// Google Maps directions link (opens the app on phones). Uses coordinates so nothing is re-geocoded.
export function mapsLink(start: RoutePoint, stops: RoutePoint[], returnToStart: boolean): string {
  const pt = (p: RoutePoint) => `${p.lat},${p.lng}`;
  const destination = returnToStart ? start : stops[stops.length - 1];
  const via = returnToStart ? stops : stops.slice(0, -1);
  let url = `https://www.google.com/maps/dir/?api=1&travelmode=driving&origin=${encodeURIComponent(pt(start))}&destination=${encodeURIComponent(pt(destination))}`;
  if (via.length) url += `&waypoints=${encodeURIComponent(via.map(pt).join("|"))}`;
  return url;
}
