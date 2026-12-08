import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";
import { isPaidUser } from "@/lib/plan-access";
import { checkCredits } from "@/lib/automation-billing";
import { ensureSmsWebhook, sendSignalWireSms } from "@/lib/telephony/signalwire";
import { normalizePhone } from "@/lib/omnipulse";
import { alertOwner } from "@/lib/proofpulse-core";

// Shared plumbing for system automations (the ones systems call on their own, with no human in the loop).

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const APP_URL = () => process.env.APP_URL || "https://dashboard.knoxified.org";
const SMS_DAILY_CAP = 300;

export type Gate = { ok: true; catalog: { id: string; credit_cost: number } } | { ok: false; skipped: string };

// Paid account + catalog row exists + the account has this automation switched on.
export async function gateAutomation(userId: string, key: string): Promise<Gate> {
  if (!UUID_RE.test(userId)) return { ok: false, skipped: "bad_input" };
  if (!(await isPaidUser(userId))) return { ok: false, skipped: "not_paid" };
  const { data: cat } = await supabaseAdmin.from("automation_catalog").select("id, credit_cost").eq("key", key).eq("is_active", true).maybeSingle();
  if (!cat) return { ok: false, skipped: "no_catalog" };
  const { data: ua } = await supabaseAdmin.from("user_automations").select("is_enabled").eq("user_id", userId).eq("automation_id", cat.id).maybeSingle();
  if (!ua?.is_enabled) return { ok: false, skipped: "automation_off" };
  return { ok: true, catalog: { id: cat.id, credit_cost: cat.credit_cost ?? 0 } };
}

export async function hasCredits(userId: string, cost: number): Promise<boolean> {
  return (await checkCredits(userId, cost)).ok;
}

// One credit-bearing run. The idempotency key makes a retry harmless.
export async function chargeRun(userId: string, catalogId: string, key: string, idem: string, input: Record<string, unknown> = {}) {
  const { error } = await supabaseAdmin.from("automation_runs").insert({
    user_id: userId, automation_id: catalogId, automation_key: key, run_units: 1, status: "completed",
    input_data: input, output_data: {}, completed_at: new Date().toISOString(), idempotency_key: idem,
  });
  if (error && error.code !== "23505") console.error(`${key} billing insert failed:`, error.message);
}

export type SmsOut = { ok: true; sid: string | null; from: string } | { ok: false; skipped: string };

// Sends one SMS from the account's own provisioned number. Never throws.
export async function sendFromAccount(p: { userId: string; to: string; body: string; respectOptOut?: boolean; extra?: Record<string, unknown> }): Promise<SmsOut> {
  try {
    const to = normalizePhone(p.to);
    if (!to) return { ok: false, skipped: "no_phone" };
    const { data: num } = await supabaseAdmin.from("phone_number_mappings").select("phone_number, provider_number_id, sms_provider")
      .eq("user_id", p.userId).eq("source", "provisioned").eq("is_active", true).eq("sms_enabled", true)
      .is("released_at", null).is("lapsed_at", null).limit(1).maybeSingle();
    if (!num || num.sms_provider !== "signalwire") return { ok: false, skipped: "no_number" };
    let body = p.body.trim().slice(0, 320);
    if (p.respectOptOut !== false) {
      const { data: optout } = await supabaseAdmin.from("sms_optouts").select("id").eq("user_id", p.userId).eq("phone", to).maybeSingle();
      if (optout) return { ok: false, skipped: "opted_out" };
      const dayStart = new Date(); dayStart.setUTCHours(0, 0, 0, 0);
      const { count } = await supabaseAdmin.from("sms_messages").select("id", { count: "exact", head: true })
        .eq("user_id", p.userId).eq("direction", "outbound").gte("created_at", dayStart.toISOString());
      if ((count ?? 0) >= SMS_DAILY_CAP) return { ok: false, skipped: "daily_cap" };
      if (!/stop/i.test(body)) body += " Reply STOP to opt out.";
    }
    await ensureSmsWebhook(num.provider_number_id).catch(() => {});
    const res = await sendSignalWireSms(num.phone_number, to, body);
    if (!res.ok) {
      if (res.code === 21610) await supabaseAdmin.from("sms_optouts").upsert({ user_id: p.userId, phone: to }, { onConflict: "user_id,phone", ignoreDuplicates: true });
      return { ok: false, skipped: res.code === 21610 ? "opted_out" : "provider_error" };
    }
    await supabaseAdmin.from("sms_messages").insert({
      user_id: p.userId, direction: "outbound", from_number: num.phone_number, to_number: to, body, provider_message_id: res.sid, status: "sent", ...(p.extra || {}),
    });
    return { ok: true, sid: res.sid, from: num.phone_number };
  } catch (err) {
    console.error("sendFromAccount failed:", err);
    return { ok: false, skipped: "provider_error" };
  }
}

export type AlertPrefs = { alert_phone?: string | null; alert_sms?: boolean | null; alert_email?: boolean | null };

// Tells the owner by SMS and/or email, on its own. Best effort: the work is already saved.
export async function notifyOwner(userId: string, prefs: AlertPrefs | null, msg: { sms: string; subject: string; body: string }, opts: { sms?: boolean; email?: boolean } = {}) {
  if (opts.sms !== false && prefs?.alert_sms !== false) {
    let to = prefs?.alert_phone ? normalizePhone(prefs.alert_phone) : null;
    if (!to) {
      const { data: cfg } = await supabaseAdmin.from("agent_configs").select("business_phone").eq("user_id", userId).maybeSingle();
      to = cfg?.business_phone ? normalizePhone(cfg.business_phone) : null;
    }
    if (to) await sendFromAccount({ userId, to, body: msg.sms, respectOptOut: false });
  }
  if (opts.email !== false && prefs?.alert_email !== false) await alertOwner(userId, msg.subject, msg.body);
}

export const SKIP_REASONS: Record<string, string> = {
  not_paid: "This automation is available on paid plans.", no_catalog: "This automation isn't set up yet.", automation_off: "This automation is switched off.",
  need_details: "Add a bit more detail.", no_credits: "Not enough automation credits.", save_failed: "Couldn't save that.", bad_input: "Invalid input.",
  already_logged: "Already logged.", no_phone: "That needs a valid phone number.", no_number: "No Knoxified number is set up for texting yet.", opted_out: "That person opted out of texts.",
  provider_error: "The text couldn't be sent.", daily_cap: "Daily text limit reached.", not_found: "Nothing found.",
};
