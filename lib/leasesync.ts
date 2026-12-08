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
