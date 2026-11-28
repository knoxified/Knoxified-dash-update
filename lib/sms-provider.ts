import "server-only";

// Twilio and SignalWire share the same Twilio-compatible REST API, so one
// implementation covers both. The customer's own account sends the texts.

export type SmsAccount = {
  provider: "twilio" | "signalwire";
  account_sid: string;
  auth_token: string;
  space_url?: string | null;
  from_number: string;
};

const SW_HOST_RE = /^[a-z0-9-]+\.signalwire\.com$/i;

export function cleanSpace(raw: string): string | null {
  const s = String(raw || "").trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "").toLowerCase();
  return SW_HOST_RE.test(s) ? s : null;
}

function base(a: Pick<SmsAccount, "provider" | "account_sid" | "space_url">) {
  if (a.provider === "twilio") return `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(a.account_sid)}`;
  const host = cleanSpace(a.space_url || "");
  if (!host) throw new Error("bad_space");
  return `https://${host}/api/laml/2010-04-01/Accounts/${encodeURIComponent(a.account_sid)}`;
}
const auth = (a: SmsAccount) => "Basic " + btoa(`${a.account_sid}:${a.auth_token}`);

export async function verifyAccount(a: SmsAccount): Promise<boolean> {
  try {
    const res = await fetch(`${base(a)}.json`, { headers: { Authorization: auth(a) } });
    return res.ok;
  } catch {
    return false;
  }
}

export type SmsResult = { ok: true; sid: string | null } | { ok: false; status: number; code: number | null; message: string };

export async function sendSms(a: SmsAccount, to: string, body: string): Promise<SmsResult> {
  try {
    const res = await fetch(`${base(a)}/Messages.json`, {
      method: "POST",
      headers: { Authorization: auth(a), "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ From: a.from_number, To: to, Body: body }).toString(),
    });
    const json: any = await res.json().catch(() => ({}));
    if (res.ok) return { ok: true, sid: json?.sid || null };
    return { ok: false, status: res.status, code: Number(json?.code) || null, message: String(json?.message || "").slice(0, 200) };
  } catch {
    return { ok: false, status: 0, code: null, message: "network" };
  }
}
