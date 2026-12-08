// Shared (client + server) EstiMate helpers. Pure functions, so the same inputs always give the same price.
export const EST_KEY = "estimate";
export const EST_STATUSES = ["estimated", "needs_quote", "won", "lost"] as const;
export type Material = { name: string; multiplier: number };
export type Rule = { id?: string; job_type: string; pricing: "per_unit" | "flat"; unit_label: string; rate: number; minimum: number; spread_pct: number; materials: Material[] };

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
const words = (s: string) => norm(s).split(" ").filter((w) => w.length >= 4 && !["with", "from", "that", "this", "work", "job", "need", "needs", "full", "new"].includes(w));

// Exact name first, then one containing the other, then the rule that shares the most meaningful words.
export function findRule<T extends { job_type: string }>(rules: T[], jobType: string): T | null {
  const j = norm(jobType);
  if (!j) return null;
  const exact = rules.find((r) => norm(r.job_type) === j);
  if (exact) return exact;
  const contain = rules.find((r) => { const n = norm(r.job_type); return n && (j.includes(n) || n.includes(j)); });
  if (contain) return contain;
  const jw = new Set(words(jobType));
  let best: T | null = null, score = 0;
  for (const r of rules) {
    const s = words(r.job_type).filter((w) => jw.has(w) || [...jw].some((x) => x.startsWith(w) || w.startsWith(x))).length;
    if (s > score) { best = r; score = s; }
  }
  return best;
}

export function materialMultiplier(rule: Rule, text: string | null | undefined): number {
  const t = norm(text || "");
  if (!t) return 1;
  const hit = (rule.materials || []).find((m) => m.name && t.includes(norm(m.name)));
  return hit && hit.multiplier > 0 ? hit.multiplier : 1;
}

function roundTo(n: number): number {
  const step = n >= 5000 ? 50 : n >= 500 ? 10 : n >= 50 ? 5 : 1;
  return Math.round(n / step) * step;
}

export function priceFrom(rule: Rule, dimensions: number | null, materials?: string | null): { low: number; high: number; total: number } | null {
  if (rule.pricing === "per_unit" && !(dimensions && dimensions > 0)) return null;
  const base = rule.pricing === "per_unit" ? rule.rate * (dimensions as number) : rule.rate;
  const total = Math.max(rule.minimum || 0, base * materialMultiplier(rule, materials));
  const spread = Math.min(Math.max(rule.spread_pct, 0), 50) / 100;
  return { total, low: roundTo(total * (1 - spread)), high: roundTo(total * (1 + spread)) };
}

export function money(n: number, currency = "USD"): string {
  try { return new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 0 }).format(n); } catch { return `${currency} ${Math.round(n)}`; }
}

// "premium=1.3, basic=0.9" -> materials list
export function parseMaterials(text: string): Material[] {
  return text.split(/[,\n]/).map((p) => p.trim()).filter(Boolean).map((p) => {
    const [name, mult] = p.split("=").map((x) => x.trim());
    return { name: (name || "").slice(0, 40), multiplier: Number(mult) };
  }).filter((m) => m.name && Number.isFinite(m.multiplier) && m.multiplier > 0 && m.multiplier <= 10).slice(0, 12);
}
export const materialsToText = (m: Material[]) => (m || []).map((x) => `${x.name}=${x.multiplier}`).join(", ");

export const DEFAULT_DISCLAIMER = "This is a preliminary estimate based on the details given. The final price is confirmed after the team reviews or inspects the job.";
