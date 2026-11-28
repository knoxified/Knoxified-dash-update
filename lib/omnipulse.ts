// Shared (client + server) OmniPulse helpers. No server-only imports here.

export const EVENT_TYPES = ["purchase", "milestone", "warning"] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export const EVENT_LABELS: Record<EventType, string> = {
  purchase: "Purchase",
  milestone: "Milestone",
  warning: "Warning",
};

export const DEFAULT_TEMPLATES: Record<EventType, string> = {
  purchase: "{{business_name}}: Hi {{name}}, thanks for your purchase of {{item}}. Reply STOP to opt out.",
  milestone: "{{business_name}}: Hi {{name}}, {{milestone}} Reply STOP to opt out.",
  warning: "{{business_name}}: Hi {{name}}, a quick heads-up: {{warning}} Reply STOP to opt out.",
};

// Fields filled automatically; any other {{field}} is typed in when sending.
export const SMS_AUTO_FIELDS = ["name", "business_name"] as const;

export const CONSENT_SOURCES = [
  "Opted in on my website or form",
  "Opted in by text message",
  "Gave consent in person or by phone",
  "Signed an agreement or order form",
] as const;

export const E164_RE = /^\+[1-9]\d{7,14}$/;

// Returns a +E.164 number or null. Numbers must include the country code.
export function normalizePhone(raw: string): string | null {
  let s = String(raw || "").trim().replace(/[\s\-().]/g, "");
  if (s.startsWith("00")) s = "+" + s.slice(2);
  return E164_RE.test(s) ? s : null;
}
