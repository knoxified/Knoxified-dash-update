// Shared (client + server) ProofPulse constants and helpers.
export const REVIEW_KEY = "review_request";
export const LOW_RATING_MAX = 3; // 3 stars or below also get the optional private feedback box
export const DELAY_OPTIONS = [1, 2, 3, 5, 7] as const;
export const DEFAULT_DELAY_DAYS = 2;
export const CHANNELS = ["auto", "email", "sms"] as const;
export type Channel = (typeof CHANNELS)[number];

export const DEFAULT_SMS =
  "Hi {name}, thanks for choosing {business_name}! We'd love to hear how your visit went: {link}";
export const DEFAULT_EMAIL_SUBJECT = "How was your visit with {business_name}?";
export const DEFAULT_EMAIL_BODY =
  "Hi {name},\n\nThanks for choosing {business_name}. Could you take a few seconds to tell us how it went?\n\n{link}\n\nThank you,\n{business_name}";

export function renderTemplate(tpl: string, v: { name: string; business_name: string; link: string }): string {
  let out = tpl.replace(/\{name\}/g, v.name).replace(/\{business_name\}/g, v.business_name).replace(/\{link\}/g, v.link);
  if (!tpl.includes("{link}")) out += `\n${v.link}`; // the link must always be there
  return out;
}

export function isHttpsUrl(s: string): boolean {
  try { return new URL(s).protocol === "https:"; } catch { return false; }
}
