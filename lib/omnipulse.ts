// Shared (client + server) OmniPulse helpers. No server-only imports here.

export const TRIGGERS = ["booked", "follow_up", "missed"] as const;
export type Trigger = (typeof TRIGGERS)[number];

export const TRIGGER_INFO: Record<Trigger, { label: string; help: string; defaultOn: boolean }> = {
  booked: { label: "Appointment confirmation", help: "Sent after a call where the agent booked an appointment.", defaultOn: true },
  follow_up: { label: "Message received", help: "Sent after a caller asked for a call back or left a message for your team.", defaultOn: true },
  missed: { label: "Missed call", help: "Sent when a caller hung up before saying anything. Off by default.", defaultOn: false },
};

export const DEFAULT_BODIES: Record<Trigger, string> = {
  booked: "{{business_name}}: Hi {{name}}, your appointment is confirmed. We look forward to seeing you. Reply STOP to opt out.",
  follow_up: "{{business_name}}: Hi {{name}}, thanks for calling. We got your message and will get back to you soon. Reply STOP to opt out.",
  missed: "{{business_name}}: Hi {{name}}, sorry we couldn't help on that call. Call us back any time. Reply STOP to opt out.",
};

export const E164_RE = /^\+[1-9]\d{7,14}$/;
export function normalizePhone(raw: string): string | null {
  let s = String(raw || "").trim().replace(/[\s\-().]/g, "");
  if (s.startsWith("00")) s = "+" + s.slice(2);
  return E164_RE.test(s) ? s : null;
}

export function renderSms(template: string, values: { name: string; business_name: string }): string {
  return template.replace(/\{\{\s*(name|business_name)\s*\}\}/gi, (_, k) => values[String(k).toLowerCase() as "name" | "business_name"]);
}
