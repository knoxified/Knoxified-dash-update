// Shared (client + server) EstiMate helpers. Pure functions: the same inputs always give the same numbers.
//
// Where a price comes from, in order:
//   1. price_list   - the business's own prices (agent_configs.services), when the job matches one
//   2. market_table - a built-in US cost model for common trades (below), when the business is in the US
//   3. ai_ballpark  - a bounded model estimate in the business's own currency, for everything else
// Nothing here needs the business to open the dashboard. The table is approximate national averages, edit freely.
export const EST_KEY = "estimate";
export const EST_STATUSES = ["estimated", "needs_quote", "won", "lost"] as const;
export type Basis = "price_list" | "market_table" | "ai_ballpark";
export type Unit = "sqft" | "lf" | "kw" | "each" | "flat";

export type Market = { key: string; label: string; match: RegExp; unit: Unit; low: number; high: number; daysLow: number; daysHigh: number };

// USD, installed price per unit (or flat). low/high are the typical range, not the extremes.
export const MARKET: Market[] = [
  { key: "roof_replace", label: "roof replacement", match: /\broof(ing)?\b.*\b(replac|new|install|tear)|\b(replac|new|install|tear).*\broof/i, unit: "sqft", low: 5.5, high: 12, daysLow: 2, daysHigh: 5 },
  { key: "roof_repair", label: "roof repair", match: /\broof\b.*(repair|leak|patch|fix)|\b(repair|fix|patch|leak\w*).*\broof/i, unit: "flat", low: 400, high: 1500, daysLow: 1, daysHigh: 1 },
  { key: "roof_inspect", label: "roof inspection", match: /\broof\b.*inspect|inspect.*\broof/i, unit: "flat", low: 150, high: 400, daysLow: 1, daysHigh: 1 },
  { key: "paint_int", label: "interior painting", match: /\b(interior|inside|room|living room|bedroom|house)\b.*paint|paint.*\b(interior|inside|room|bedroom|living)/i, unit: "sqft", low: 2, high: 5, daysLow: 2, daysHigh: 5 },
  { key: "paint_ext", label: "exterior painting", match: /\b(exterior|outside|outdoor)\b.*paint|paint.*\b(exterior|outside|outdoor)/i, unit: "sqft", low: 1.5, high: 4, daysLow: 3, daysHigh: 7 },
  { key: "flooring", label: "flooring installation", match: /\b(floor(ing)?|hardwood|laminate|vinyl plank|tile|carpet)\b.*(install|replac|new|lay)|\b(install|replac|new|lay)\b.*\b(floor(ing)?|hardwood|laminate|tile|carpet)/i, unit: "sqft", low: 4, high: 14, daysLow: 2, daysHigh: 5 },
  { key: "drywall", label: "drywall", match: /\bdrywall|sheetrock|plasterboard/i, unit: "sqft", low: 2, high: 4.5, daysLow: 2, daysHigh: 5 },
  { key: "insulation", label: "insulation", match: /\binsulat/i, unit: "sqft", low: 1.5, high: 4, daysLow: 1, daysHigh: 3 },
  { key: "siding", label: "siding installation", match: /\bsiding/i, unit: "sqft", low: 5, high: 14, daysLow: 3, daysHigh: 7 },
  { key: "concrete", label: "concrete work", match: /\b(concrete|driveway|patio slab|sidewalk)/i, unit: "sqft", low: 6, high: 15, daysLow: 3, daysHigh: 7 },
  { key: "deck", label: "deck building", match: /\bdeck\b/i, unit: "sqft", low: 25, high: 65, daysLow: 5, daysHigh: 15 },
  { key: "fence", label: "fence installation", match: /\bfenc(e|ing)/i, unit: "lf", low: 20, high: 60, daysLow: 2, daysHigh: 5 },
  { key: "gutter", label: "gutter installation", match: /\bgutter.*(install|replac|new)|(install|replac|new).*\bgutter/i, unit: "lf", low: 8, high: 20, daysLow: 1, daysHigh: 2 },
  { key: "gutter_clean", label: "gutter cleaning", match: /\bgutter.*clean|clean.*\bgutter/i, unit: "flat", low: 120, high: 300, daysLow: 1, daysHigh: 1 },
  { key: "windows", label: "window replacement", match: /\bwindows?\b.*(replac|install|new)|(replac|install|new).*\bwindows?/i, unit: "each", low: 450, high: 1300, daysLow: 1, daysHigh: 3 },
  { key: "solar", label: "solar panel installation", match: /\bsolar/i, unit: "kw", low: 2500, high: 3500, daysLow: 1, daysHigh: 3 },
  { key: "kitchen", label: "kitchen remodel", match: /\bkitchen\b.*(remodel|renovat|redo)|(remodel|renovat).*\bkitchen/i, unit: "flat", low: 15000, high: 50000, daysLow: 20, daysHigh: 40 },
  { key: "bath", label: "bathroom remodel", match: /\bbath(room)?\b.*(remodel|renovat|redo)|(remodel|renovat).*\bbath/i, unit: "flat", low: 6000, high: 20000, daysLow: 7, daysHigh: 20 },
  { key: "hvac_install", label: "HVAC installation", match: /\b(hvac|furnace|central (air|ac)|heat pump|air condition\w*)\b.*(install|replac|new)|(install|replac|new).*\b(hvac|furnace|central air|heat pump|air condition\w*)/i, unit: "flat", low: 5000, high: 12000, daysLow: 1, daysHigh: 3 },
  { key: "hvac_repair", label: "HVAC repair", match: /\b(hvac|a\/c|\bac\b|air condition\w*|furnace|heater|heating)\b.*(repair|fix|broken|not working|service|tune)|(repair|fix|service|tune).*\b(hvac|a\/c|\bac\b|furnace|heater)/i, unit: "flat", low: 150, high: 650, daysLow: 1, daysHigh: 1 },
  { key: "water_heater", label: "water heater replacement", match: /\bwater heater/i, unit: "flat", low: 1200, high: 3500, daysLow: 1, daysHigh: 1 },
  { key: "drain", label: "drain cleaning", match: /\b(drain|clog|sewer line)/i, unit: "flat", low: 120, high: 350, daysLow: 1, daysHigh: 1 },
  { key: "plumb_repair", label: "plumbing repair", match: /\b(plumb\w*|leak\w*|pipe|faucet|toilet)\b/i, unit: "flat", low: 150, high: 600, daysLow: 1, daysHigh: 1 },
  { key: "panel", label: "electrical panel upgrade", match: /\b(panel|breaker box|service upgrade)/i, unit: "flat", low: 1500, high: 4000, daysLow: 1, daysHigh: 2 },
  { key: "elec_repair", label: "electrical repair", match: /\belectric\w*|\b(outlet|wiring|rewire)/i, unit: "flat", low: 150, high: 500, daysLow: 1, daysHigh: 1 },
  { key: "tree", label: "tree removal", match: /\btree\b.*(remov|cut|trim|take down)|(remov|cut|trim).*\btree/i, unit: "flat", low: 400, high: 1800, daysLow: 1, daysHigh: 1 },
  { key: "pressure", label: "pressure washing", match: /\bpressure (wash|clean)|power wash/i, unit: "flat", low: 150, high: 450, daysLow: 1, daysHigh: 1 },
  { key: "landscape", label: "landscaping", match: /\b(landscap\w*|lawn|sod|garden)\b/i, unit: "sqft", low: 1, high: 4, daysLow: 1, daysHigh: 5 },
];

export const UNIT_WORD: Record<Unit, string> = { sqft: "square feet", lf: "linear feet", kw: "kilowatts of capacity", each: "how many", flat: "" };

export function findMarket(job: string): Market | null {
  return MARKET.find((m) => m.match.test(job)) || null;
}

// "premium", "high end" push the range up; "basic", "budget" pull it down. Anything else leaves it alone.
export function materialFactor(text: string | null | undefined): number {
  const t = (text || "").toLowerCase();
  if (/\b(premium|luxury|high[- ]?end|top[- ]?of[- ]?the[- ]?line|designer)\b/.test(t)) return 1.3;
  if (/\b(basic|budget|cheap|economy|standard grade|low[- ]?cost)\b/.test(t)) return 0.85;
  return 1;
}

function roundTo(n: number): number {
  const step = n >= 5000 ? 100 : n >= 1000 ? 50 : n >= 200 ? 10 : n >= 50 ? 5 : 1;
  return Math.max(step, Math.round(n / step) * step);
}

// Returns null when the unit needs a size and none was given.
export function priceFromMarket(m: Market, size: number | null, materials?: string | null): { low: number; high: number } | null {
  const f = materialFactor(materials);
  if (m.unit === "flat") return { low: roundTo(m.low * f), high: roundTo(m.high * f) };
  if (!(size && size > 0)) return null;
  return { low: roundTo(m.low * size * f), high: roundTo(m.high * size * f) };
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
const words = (s: string) => norm(s).split(" ").filter((w) => w.length >= 4 && !["with", "from", "that", "this", "work", "need", "needs", "full", "service", "services"].includes(w));

// The business's own price list: exact name, then one containing the other, then the most shared meaningful words.
export function findListed<T extends { name: string; price: number }>(list: T[], job: string): T | null {
  const items = list.filter((s) => s.price > 0);
  const j = norm(job);
  if (!j || !items.length) return null;
  const exact = items.find((s) => norm(s.name) === j) || items.find((s) => { const n = norm(s.name); return n && (j.includes(n) || n.includes(j)); });
  if (exact) return exact;
  const jw = words(job);
  let best: T | null = null, score = 0;
  for (const s of items) {
    const hit = words(s.name).filter((w) => jw.some((x) => x === w || x.startsWith(w) || w.startsWith(x))).length;
    if (hit > score) { best = s; score = hit; }
  }
  return best;
}

export function priceFromList(price: number): { low: number; high: number } {
  return { low: roundTo(price * 0.88), high: roundTo(price * 1.12) };
}

export function durationText(lo: number | null | undefined, hi: number | null | undefined): string | null {
  if (!lo || !hi) return null;
  if (hi >= 14 && lo >= 14) return `${Math.round(lo / 7)} to ${Math.round(hi / 7)} weeks`;
  return lo === hi ? (lo === 1 ? "about a day" : `about ${lo} days`) : `${lo} to ${hi} days`;
}

export function money(n: number, currency = "USD"): string {
  try { return new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 0 }).format(n); } catch { return `${currency} ${Math.round(n)}`; }
}

export const BASIS_LABEL: Record<Basis, string> = { price_list: "your price list", market_table: "market average", ai_ballpark: "AI ballpark" };
export const DEFAULT_DISCLAIMER = "This is a preliminary estimate based on the details given. The final price is confirmed after the team reviews or inspects the job.";
