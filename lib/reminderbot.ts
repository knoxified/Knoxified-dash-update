// Shared (client + server) ReminderBot / RecallBot constants and helpers. No server-only imports here.
export const CHANNELS = ["auto", "sms", "email"] as const;
export type Channel = (typeof CHANNELS)[number];
export const RECALL_MONTH_OPTIONS = [3, 6, 9, 12] as const;
export const DEFAULT_RECALL_MONTHS = 6;

export const DEFAULT_SMS_24H =
  "{business_name}: Hi {name}, a reminder that you're booked {when}. Reply 1 to confirm or 2 if you can't make it. Reply STOP to opt out.";
export const DEFAULT_SMS_1H =
  "{business_name}: Hi {name}, see you soon, you're booked {when}. Reply 1 to confirm or 2 if you can't make it. Reply STOP to opt out.";
export const DEFAULT_EMAIL_SUBJECT = "Reminder: your appointment with {business_name}";
export const DEFAULT_EMAIL_BODY =
  "Hi {name},\n\nThis is a reminder that you're booked with {business_name} {when}.\n\nIf you can't make it, just reply to this email or call us so we can find another time.\n\nSee you soon,\n{business_name}";

export const DEFAULT_RECALL_SMS =
  "{business_name}: Hi {name}, it's been a while since your last visit. Reply to this text or call us to book your next appointment. Reply STOP to opt out.";
export const DEFAULT_RECALL_EMAIL_SUBJECT = "Time for your next visit with {business_name}";
export const DEFAULT_RECALL_EMAIL_BODY =
  "Hi {name},\n\nIt's been a little while since your last visit to {business_name}, and it's a good time to book your next one.\n\nReply to this email or call us and we'll find a time that suits you.\n\nThank you,\n{business_name}";

export function renderTpl(tpl: string, v: { name: string; business_name: string; when?: string }): string {
  return tpl
    .replace(/\{name\}/g, v.name)
    .replace(/\{business_name\}/g, v.business_name)
    .replace(/\{when\}/g, v.when || "soon");
}

// "Tue, Dec 8 at 3:00 PM" in the appointment's own timezone.
export function whenText(startIso: string, tz: string): string {
  const d = new Date(startIso);
  try {
    const date = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: tz }).format(d);
    const time = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz }).format(d);
    return `${date} at ${time}`;
  } catch {
    return d.toUTCString();
  }
}

export const CONFIRM_RE = /^\s*(1|y|yes|confirm|confirmed)\s*[.!]*\s*$/i;
export const DECLINE_RE = /^\s*(2|n|no|cant|can't|cannot)\s*[.!]*\s*$/i;
