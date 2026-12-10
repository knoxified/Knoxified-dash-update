// Shared (client + server) StockSentinel helpers.
import { parseCsv } from "@/lib/leasesync";

export const SK_KEY = "stocksentinel";
export type StockStatus = "ok" | "low" | "out";
export type StockRow = { item: string; quantity: number; reorder_at: number };

export const itemKey = (name: string) => name.trim().toLowerCase().replace(/\s+/g, " ");
export function stockStatus(qty: number, reorderAt: number): StockStatus {
  if (qty <= 0) return "out";
  return reorderAt > 0 && qty <= reorderAt ? "low" : "ok";
}

// Finds columns by header (item/product/sku, quantity/on hand, reorder/min), else assumes: item, quantity, reorder level.
export function stockFromCsv(text: string): { rows: StockRow[]; bad: number } {
  const grid = parseCsv(text);
  if (!grid.length) return { rows: [], bad: 0 };
  const hdr = grid[0].map((h) => h.trim().toLowerCase());
  const find = (re: RegExp) => hdr.findIndex((h) => re.test(h));
  const iName = find(/item|product|sku|name|description/), iQty = find(/qty|quantity|stock|on.?hand|available|units|count/), iRe = find(/reorder|re-order|min|threshold|par|low/);
  const hasHeader = iName >= 0 && iQty >= 0;
  const idx = hasHeader ? { name: iName, qty: iQty, re: iRe } : { name: 0, qty: 1, re: 2 };
  const rows: StockRow[] = []; let bad = 0;
  for (const r of grid.slice(hasHeader ? 1 : 0)) {
    const name = (r[idx.name] || "").trim();
    const qty = Number((r[idx.qty] || "").replace(/[, ]/g, ""));
    const re = idx.re >= 0 ? Number((r[idx.re] || "").replace(/[, ]/g, "")) : 0;
    if (!name || !Number.isFinite(qty)) { bad++; continue; }
    rows.push({ item: name.slice(0, 120), quantity: qty, reorder_at: Number.isFinite(re) && re > 0 ? re : 0 });
  }
  return { rows: rows.slice(0, 2000), bad };
}

const words = (s: string) => itemKey(s).split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
// Exact name, then one containing the other, then the item sharing the most words.
export function findStockItem<T extends { item: string }>(items: T[], query: string): T | null {
  const q = itemKey(query);
  if (!q) return null;
  const exact = items.find((i) => itemKey(i.item) === q) || items.find((i) => { const n = itemKey(i.item); return n.includes(q) || q.includes(n); });
  if (exact) return exact;
  const qw = words(query);
  let best: T | null = null, score = 0;
  for (const i of items) { const hit = words(i.item).filter((w) => qw.some((x) => x === w || x.startsWith(w) || w.startsWith(x))).length; if (hit > score) { best = i; score = hit; } }
  return score >= 1 && qw.length <= 3 ? best : score >= 2 ? best : null;
}
