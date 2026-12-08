// Shared (client + server) LeaseSync helpers.
export const LS_KEY = "leasesync";
export const LEASE_STATUSES = ["active", "renewing", "not_renewing", "ended"] as const;
export const DEFAULT_DAYS = [90, 60, 30];
export const DEFAULT_SMS = "Hi {name}, this is {business}. Your lease for {unit} ends on {date} ({days} days). Would you like to renew? Reply 1 for YES or 2 for NO.";
export const DEFAULT_EMAIL_SUBJECT = "Your lease at {unit} ends on {date}";
export const DEFAULT_EMAIL_BODY = "Hi {name},\n\nYour lease for {unit} ends on {date}, which is {days} days away. We would love to have you stay. Please reply to this email or call us to talk about renewing.\n\nThank you,\n{business}";

export function fill(t: string, v: Record<string, string>) {
  return t.replace(/\{(name|business|unit|date|days)\}/g, (_, k) => v[k] ?? "");
}
export function daysUntil(dateStr: string, now = new Date()): number {
  const today = Date.parse(now.toISOString().slice(0, 10));
  return Math.round((Date.parse(dateStr) - today) / 86400000);
}
export function parseDays(input: string): number[] {
  const out = Array.from(new Set(input.split(/[\s,]+/).map((x) => parseInt(x, 10)).filter((n) => Number.isFinite(n) && n >= 1 && n <= 365)));
  return out.sort((a, b) => b - a).slice(0, 5);
}
// One lease per line: name, phone, email, unit, YYYY-MM-DD (phone and email may be blank).
export function parseLeaseLines(text: string): { rows: { tenant_name: string; phone: string; email: string; unit: string; lease_end: string }[]; bad: number } {
  const rows: { tenant_name: string; phone: string; email: string; unit: string; lease_end: string }[] = [];
  let bad = 0;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [name, phone, email, unit, date] = line.split(/\t|,/).map((x) => x.trim());
    if (!name || !/^\d{4}-\d{2}-\d{2}$/.test(date || "") || Number.isNaN(Date.parse(date))) { bad++; continue; }
    rows.push({ tenant_name: name.slice(0, 120), phone: phone || "", email: email || "", unit: (unit || "").slice(0, 80), lease_end: date });
  }
  return { rows: rows.slice(0, 500), bad };
}

// ---- Sheet sync helpers ----
export const sourceKey = (name: string, unit?: string | null) => `${name.trim().toLowerCase()}|${(unit || "").trim().toLowerCase()}`;

// Minimal CSV parser: handles quoted cells, commas and newlines inside quotes, and \r\n.
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); cell = ""; if (row.some((x) => x.trim())) rows.push(row); row = []; }
    else cell += c;
  }
  row.push(cell); if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}

// 2027-03-31, 3/31/2027, 31/3/2027 (when the first number can only be a day), or "Mar 31, 2027" -> YYYY-MM-DD
export function toIsoDate(raw: string): string | null {
  const t = (raw || "").trim();
  if (!t) return null;
  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = t.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})$/);
  if (m) {
    let a = parseInt(m[1], 10), b = parseInt(m[2], 10); const y = m[3].length === 2 ? 2000 + parseInt(m[3], 10) : parseInt(m[3], 10);
    if (a > 12) [a, b] = [b, a]; // day first
    if (a < 1 || a > 12 || b < 1 || b > 31) return null;
    return `${y}-${String(a).padStart(2, "0")}-${String(b).padStart(2, "0")}`;
  }
  const d = Date.parse(t);
  return Number.isNaN(d) ? null : new Date(d).toISOString().slice(0, 10);
}

export type LeaseRow = { tenant_name: string; phone: string; email: string; unit: string; lease_end: string };

// Finds the columns by their headers when there is a header row, otherwise assumes: name, phone, email, unit, end date.
export function leasesFromCsv(text: string): { rows: LeaseRow[]; bad: number } {
  const grid = parseCsv(text);
  if (!grid.length) return { rows: [], bad: 0 };
  const find = (hdr: string[], re: RegExp) => hdr.findIndex((h) => re.test(h));
  const hdr = grid[0].map((h) => h.trim().toLowerCase());
  const iDate = find(hdr, /(lease.*(end|expir|to|until))|(end.*date)|expir|renewal/);
  const hasHeader = iDate >= 0 && find(hdr, /name|tenant|resident/) >= 0;
  const idx = hasHeader
    ? { name: find(hdr, /name|tenant|resident/), phone: find(hdr, /phone|mobile|cell|tel/), email: find(hdr, /e-?mail/), unit: find(hdr, /unit|apt|apartment|suite|property|address/), date: iDate }
    : { name: 0, phone: 1, email: 2, unit: 3, date: 4 };
  const rows: LeaseRow[] = []; let bad = 0;
  for (const r of grid.slice(hasHeader ? 1 : 0)) {
    const name = (r[idx.name] || "").trim(); const date = toIsoDate(r[idx.date] || "");
    if (!name || !date) { bad++; continue; }
    rows.push({ tenant_name: name.slice(0, 120), phone: idx.phone >= 0 ? (r[idx.phone] || "").trim() : "", email: idx.email >= 0 ? (r[idx.email] || "").trim() : "", unit: idx.unit >= 0 ? (r[idx.unit] || "").trim().slice(0, 80) : "", lease_end: date });
  }
  return { rows: rows.slice(0, 500), bad };
}

// Only Google Sheets links are accepted. Returns the CSV export URL, or null.
export function sheetCsvUrl(input: string): string | null {
  try {
    const u = new URL(input.trim());
    if (u.protocol !== "https:" || u.hostname !== "docs.google.com" || !u.pathname.startsWith("/spreadsheets/")) return null;
    if (/\/pub$/.test(u.pathname)) { u.searchParams.set("output", "csv"); return u.toString(); }
    const id = u.pathname.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,})/)?.[1];
    if (!id) return null;
    const gid = (u.hash.match(/gid=(\d+)/) || u.search.match(/gid=(\d+)/))?.[1];
    return `https://docs.google.com/spreadsheets/d/${id}/export?format=csv${gid ? `&gid=${gid}` : ""}`;
  } catch { return null; }
}
