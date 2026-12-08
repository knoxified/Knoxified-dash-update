// Shared (client + server) CaseSync helpers. No server-only imports here.
export const CASE_KEY = "casesync";
export const CASE_TYPES = [
  "Personal injury", "Family law", "Criminal defense", "Immigration", "Employment",
  "Real estate", "Business / corporate", "Estate / wills", "Other",
] as const;
export const STATUSES = ["new", "reviewed", "accepted", "declined"] as const;
export type CaseStatus = (typeof STATUSES)[number];
export type Urgency = "normal" | "high";

// Words that make an inquiry time-sensitive. Plain code on purpose: the same input always gives the same answer.
const URGENT_RE = /\b(arrest(ed)?|custody|jail|bail|court date|hearing|deadline|served|subpoena|summons|statute of limitations|restraining order|protective order|eviction|deport(ation|ed)?|emergency|tomorrow|today)\b/i;

export function urgencyFromText(text: string, hint?: string | null): Urgency {
  if (hint === "high") return "high";
  return URGENT_RE.test(text) ? "high" : "normal";
}

export function normalizeCaseType(raw: string | null | undefined): string {
  const s = String(raw || "").trim().toLowerCase();
  if (!s) return "Other";
  const hit = CASE_TYPES.find((t) => t.toLowerCase() === s) || CASE_TYPES.find((t) => s.includes(t.toLowerCase().split(" ")[0]));
  return hit || "Other";
}

export const DEFAULT_DECLINE =
  "That isn't an area our firm handles. We'd suggest your local bar association's referral service, they can point you to the right lawyer.";
